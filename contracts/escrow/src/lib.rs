//! Two-party milestone escrow: one contract instance per agreement.
//! Rules follow SPEC.md, "How it works". Time rules (silence, grace, freeze)
//! are applied whenever a stage is touched; anyone may call `tick` to apply them.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env, Vec,
};

/// Grace period after a target due date before an undelivered stage is refunded.
pub const GRACE_SECS: u64 = 5 * 24 * 60 * 60;
/// Most stages one agreement may hold.
pub const MAX_STAGES: u32 = 20;
const BPS: i128 = 10_000;
const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 60 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotParty = 1,
    AlreadySigned = 2,
    WrongAgreement = 3,
    NotActive = 4,
    Ended = 5,
    BadAmount = 6,
    NoFunds = 7,
    NoStage = 8,
    WrongStatus = 9,
    BadOffer = 10,
    DuePassed = 11,
    NoChange = 12,
    OwnChange = 13,
    BadTerms = 14,
    TooManyStages = 15,
    BadDate = 16,
}

/// Master terms, fixed at creation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    /// Fingerprint of the agreement text the app stores.
    pub agreement_hash: BytesN<32>,
    /// How long the buyer has to answer a delivery.
    pub response_secs: u64,
    /// Fixed dates (no grace) or target dates (5-day grace).
    pub fixed_dates: bool,
    /// Dispute freeze period.
    pub freeze_secs: u64,
    /// Seller's share of a disputed stage when the freeze ends, in basis points.
    pub seller_split_bps: u32,
    /// Project ends by itself at this time.
    pub end_due: Option<u64>,
    /// Project ends by itself after this long with no activity.
    pub inactivity_secs: Option<u64>,
    /// Platform-wide inactivity limit: backstop for project end and for silence after a rejection.
    pub platform_limit_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StagePlan {
    pub amount: i128,
    pub due: u64,
    /// Non-refundable deposit: paid to the seller as soon as it is funded.
    pub deposit: bool,
    /// Fingerprint of the stage's deliverable and definition of done.
    pub terms_hash: BytesN<32>,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Status {
    Unfunded,
    Funded,
    Review,
    Rejected,
    Disputed,
    Paid,
    PartPaid,
    Refunded,
    Split,
    Settled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    /// Lower amount the buyer will pay instead.
    pub lower_amount: Option<i128>,
    /// Buyer asks for a fix.
    pub fix: bool,
    /// New delivery date for the fix.
    pub fix_due: Option<u64>,
    /// Fingerprint of what is wrong.
    pub reason_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stage {
    pub id: u32,
    pub plan: StagePlan,
    pub status: Status,
    /// When the current status began.
    pub since: u64,
    pub offer: MaybeOffer,
    /// Seller amounts each party proposes to settle a dispute.
    pub buyer_settle: Option<i128>,
    pub seller_settle: Option<i128>,
    /// What the seller received from this stage.
    pub paid_to_seller: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Change {
    Add(StagePlan),
    Edit(u32, StagePlan),
    Delete(u32),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pending {
    pub by: Address,
    pub changes: Vec<Change>,
}

/// The buyer's current offer on a rejected stage, if any.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MaybeOffer {
    None,
    Made(Offer),
}

impl MaybeOffer {
    pub fn get(&self) -> Option<Offer> {
        match self {
            MaybeOffer::Made(o) => Some(o.clone()),
            MaybeOffer::None => None,
        }
    }
}

/// A proposed change to unfunded stages awaiting the other party, if any.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MaybePending {
    None,
    Proposed(Pending),
}

impl MaybePending {
    pub fn get(&self) -> Option<Pending> {
        match self {
            MaybePending::Proposed(p) => Some(p.clone()),
            MaybePending::None => None,
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub buyer: Address,
    pub seller: Address,
    pub token: Address,
    pub terms: Terms,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct State {
    pub signed_buyer: bool,
    pub signed_seller: bool,
    pub active_at: Option<u64>,
    pub master: i128,
    pub last_activity: u64,
    pub ended_at: Option<u64>,
    pub next_id: u32,
    pub stage_ids: Vec<u32>,
    pub pending: MaybePending,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Info {
    pub config: Config,
    pub state: State,
}

#[contracttype]
enum Key {
    Config,
    State,
    Stage(u32),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StageChanged {
    #[topic]
    pub id: u32,
    pub status: Status,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProjectChanged {
    pub master: i128,
    pub active: bool,
    pub ended: bool,
}

#[contract]
pub struct Escrow;

// ---------- pure rules ----------

/// Applies every time rule that has come due. Returns the new stage and the
/// money it moves: (to seller, back to master).
fn apply_timers(terms: &Terms, s: &Stage, now: u64) -> (Stage, i128, i128) {
    let mut s = s.clone();
    let mut to_seller = 0i128;
    let mut to_master = 0i128;
    loop {
        match s.status {
            Status::Funded => {
                if terms.fixed_dates && now >= s.plan.due {
                    s.status = Status::Review;
                    s.since = s.plan.due;
                } else if !terms.fixed_dates && now >= s.plan.due + GRACE_SECS {
                    s.status = Status::Refunded;
                    s.since = s.plan.due + GRACE_SECS;
                    to_master += s.plan.amount;
                } else {
                    break;
                }
            }
            Status::Review => {
                let t = s.since + terms.response_secs;
                if now >= t {
                    s.status = Status::Paid;
                    s.since = t;
                    s.paid_to_seller = s.plan.amount;
                    to_seller += s.plan.amount;
                } else {
                    break;
                }
            }
            Status::Rejected => {
                let limit = s.since + terms.platform_limit_secs;
                let fix_at = match (&s.offer, terms.fixed_dates) {
                    (MaybeOffer::Made(o), true) => o.fix_due,
                    _ => None,
                };
                match fix_at {
                    Some(f) if f <= limit && now >= f => {
                        s.status = Status::Review;
                        s.since = f;
                        s.offer = MaybeOffer::None;
                    }
                    _ if now >= limit => {
                        s.status = Status::Disputed;
                        s.since = limit;
                    }
                    _ => break,
                }
            }
            Status::Disputed => {
                let t = s.since + terms.freeze_secs;
                if now >= t {
                    let seller = s.plan.amount * terms.seller_split_bps as i128 / BPS;
                    s.status = Status::Split;
                    s.since = t;
                    s.paid_to_seller = seller;
                    to_seller += seller;
                    to_master += s.plan.amount - seller;
                } else {
                    break;
                }
            }
            _ => break,
        }
    }
    (s, to_seller, to_master)
}

/// When the project ended, or ends by itself, if it has.
fn effective_end(terms: &Terms, st: &State, now: u64) -> Option<u64> {
    if st.ended_at.is_some() || st.active_at.is_none() {
        return st.ended_at;
    }
    let mut end: Option<u64> = None;
    let mut consider = |t: u64| {
        if now >= t && end.map_or(true, |e| t < e) {
            end = Some(t);
        }
    };
    if let Some(d) = terms.end_due {
        consider(d);
    }
    if let Some(i) = terms.inactivity_secs {
        consider(st.last_activity + i);
    }
    consider(st.last_activity + terms.platform_limit_secs);
    end
}

fn valid_plan(env: &Env, p: &StagePlan) -> Result<(), Error> {
    if p.amount <= 0 {
        return Err(Error::BadAmount);
    }
    if p.due <= env.ledger().timestamp() {
        return Err(Error::BadDate);
    }
    Ok(())
}

// ---------- storage ----------

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn raw_state(env: &Env) -> State {
    env.storage().instance().get(&Key::State).unwrap()
}

fn save_state(env: &Env, st: &State) {
    env.storage().instance().set(&Key::State, st);
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn raw_stage(env: &Env, id: u32) -> Result<Stage, Error> {
    env.storage()
        .persistent()
        .get(&Key::Stage(id))
        .ok_or(Error::NoStage)
}

fn save_stage(env: &Env, s: &Stage) {
    let k = Key::Stage(s.id);
    env.storage().persistent().set(&k, s);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn pay(env: &Env, cfg: &Config, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, &cfg.token).transfer(&env.current_contract_address(), to, &amount);
    }
}

/// Loads an active agreement with its end state brought up to date.
fn load_active(env: &Env) -> Result<(Config, State), Error> {
    let cfg = config(env);
    let mut st = raw_state(env);
    if st.active_at.is_none() {
        return Err(Error::NotActive);
    }
    let now = env.ledger().timestamp();
    if st.ended_at.is_none() {
        if let Some(e) = effective_end(&cfg.terms, &st, now) {
            st.ended_at = Some(e);
            st.pending = MaybePending::None;
        }
    }
    Ok((cfg, st))
}

/// Loads a stage and applies its due time rules, moving the money.
fn sync_stage(env: &Env, cfg: &Config, st: &mut State, id: u32) -> Result<Stage, Error> {
    let old = raw_stage(env, id)?;
    let (s, to_seller, to_master) = apply_timers(&cfg.terms, &old, env.ledger().timestamp());
    if s != old {
        pay(env, cfg, &cfg.seller, to_seller);
        st.master += to_master;
        save_stage(env, &s);
        StageChanged {
            id,
            status: s.status,
        }
        .publish(env);
    }
    Ok(s)
}

fn sync_all(env: &Env, cfg: &Config, st: &mut State) {
    for id in st.stage_ids.clone().iter() {
        let _ = sync_stage(env, cfg, st, id);
    }
}

fn require_party(cfg: &Config, by: &Address) -> Result<(), Error> {
    if *by != cfg.buyer && *by != cfg.seller {
        return Err(Error::NotParty);
    }
    by.require_auth();
    Ok(())
}

fn set_status(env: &Env, s: &mut Stage, status: Status) {
    s.status = status;
    s.since = env.ledger().timestamp();
    save_stage(env, s);
    StageChanged { id: s.id, status }.publish(env);
}

fn finish(env: &Env, st: &mut State) {
    st.last_activity = env.ledger().timestamp();
    save_state(env, st);
    ProjectChanged {
        master: st.master,
        active: st.active_at.is_some(),
        ended: st.ended_at.is_some(),
    }
    .publish(env);
}

fn new_stage(id: u32, plan: StagePlan) -> Stage {
    Stage {
        id,
        plan,
        status: Status::Unfunded,
        since: 0,
        offer: MaybeOffer::None,
        buyer_settle: None,
        seller_settle: None,
        paid_to_seller: 0,
    }
}

#[contractimpl]
impl Escrow {
    pub fn __constructor(
        env: Env,
        buyer: Address,
        seller: Address,
        token: Address,
        terms: Terms,
        stages: Vec<StagePlan>,
    ) {
        if buyer == seller
            || terms.response_secs == 0
            || terms.platform_limit_secs == 0
            || terms.seller_split_bps > BPS as u32
            || (terms.end_due.is_some() && stages.is_empty())
        {
            panic_with_error!(&env, Error::BadTerms);
        }
        if stages.len() > MAX_STAGES {
            panic_with_error!(&env, Error::TooManyStages);
        }
        let mut st = State {
            signed_buyer: false,
            signed_seller: false,
            active_at: None,
            master: 0,
            last_activity: env.ledger().timestamp(),
            ended_at: None,
            next_id: 0,
            stage_ids: Vec::new(&env),
            pending: MaybePending::None,
        };
        for p in stages.iter() {
            if let Err(e) = valid_plan(&env, &p) {
                panic_with_error!(&env, e);
            }
            save_stage(&env, &new_stage(st.next_id, p));
            st.stage_ids.push_back(st.next_id);
            st.next_id += 1;
        }
        env.storage().instance().set(
            &Key::Config,
            &Config {
                buyer,
                seller,
                token,
                terms,
            },
        );
        save_state(&env, &st);
    }

    /// A party signs the agreement. It goes live when both have signed.
    pub fn sign(env: Env, by: Address, agreement_hash: BytesN<32>) -> Result<(), Error> {
        let cfg = config(&env);
        require_party(&cfg, &by)?;
        if agreement_hash != cfg.terms.agreement_hash {
            return Err(Error::WrongAgreement);
        }
        let mut st = raw_state(&env);
        let signed = if by == cfg.buyer {
            &mut st.signed_buyer
        } else {
            &mut st.signed_seller
        };
        if *signed {
            return Err(Error::AlreadySigned);
        }
        *signed = true;
        if st.signed_buyer && st.signed_seller {
            st.active_at = Some(env.ledger().timestamp());
        }
        finish(&env, &mut st);
        Ok(())
    }

    /// Buyer adds money to the master account.
    pub fn deposit(env: Env, amount: i128) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.buyer.require_auth();
        if st.ended_at.is_some() {
            return Err(Error::Ended);
        }
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        token::Client::new(&env, &cfg.token).transfer(
            &cfg.buyer,
            &env.current_contract_address(),
            &amount,
        );
        st.master += amount;
        finish(&env, &mut st);
        Ok(())
    }

    /// Buyer takes money out of the master account, at any time.
    pub fn withdraw(env: Env, amount: i128) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.buyer.require_auth();
        sync_all(&env, &cfg, &mut st);
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if amount > st.master {
            return Err(Error::NoFunds);
        }
        st.master -= amount;
        pay(&env, &cfg, &cfg.buyer, amount);
        finish(&env, &mut st);
        Ok(())
    }

    /// Buyer moves a stage's amount from the master account into the stage.
    pub fn fund(env: Env, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.buyer.require_auth();
        if st.ended_at.is_some() {
            return Err(Error::Ended);
        }
        sync_all(&env, &cfg, &mut st);
        let mut s = raw_stage(&env, id)?;
        if s.status != Status::Unfunded {
            return Err(Error::WrongStatus);
        }
        if env.ledger().timestamp() >= s.plan.due {
            return Err(Error::DuePassed);
        }
        if s.plan.amount > st.master {
            return Err(Error::NoFunds);
        }
        st.master -= s.plan.amount;
        if s.plan.deposit {
            s.paid_to_seller = s.plan.amount;
            pay(&env, &cfg, &cfg.seller, s.plan.amount);
            set_status(&env, &mut s, Status::Paid);
        } else {
            set_status(&env, &mut s, Status::Funded);
        }
        finish(&env, &mut st);
        Ok(())
    }

    /// Seller delivers, or delivers a fix after a rejection.
    pub fn deliver(env: Env, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.seller.require_auth();
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if s.status != Status::Funded && s.status != Status::Rejected {
            return Err(Error::WrongStatus);
        }
        s.offer = MaybeOffer::None;
        set_status(&env, &mut s, Status::Review);
        finish(&env, &mut st);
        Ok(())
    }

    /// Buyer accepts: the full stage amount is paid to the seller.
    pub fn accept(env: Env, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.buyer.require_auth();
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if !matches!(s.status, Status::Funded | Status::Review | Status::Rejected) {
            return Err(Error::WrongStatus);
        }
        s.paid_to_seller = s.plan.amount;
        pay(&env, &cfg, &cfg.seller, s.plan.amount);
        set_status(&env, &mut s, Status::Paid);
        finish(&env, &mut st);
        Ok(())
    }

    /// Buyer rejects a delivery with an offer: a lower amount, a fix, or both
    /// for the seller to choose. Replaces any previous offer.
    pub fn reject(env: Env, id: u32, offer: Offer) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.buyer.require_auth();
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if s.status != Status::Review {
            return Err(Error::WrongStatus);
        }
        let now = env.ledger().timestamp();
        let lower_ok = offer
            .lower_amount
            .map_or(true, |a| a >= 0 && a < s.plan.amount);
        let fix_ok = if offer.fix {
            match offer.fix_due {
                Some(d) => d > now,
                None => !cfg.terms.fixed_dates,
            }
        } else {
            offer.fix_due.is_none()
        };
        if !lower_ok || !fix_ok || (offer.lower_amount.is_none() && !offer.fix) {
            return Err(Error::BadOffer);
        }
        s.offer = MaybeOffer::Made(offer);
        set_status(&env, &mut s, Status::Rejected);
        finish(&env, &mut st);
        Ok(())
    }

    /// Seller takes the buyer's lower amount; the rest goes back to the master account.
    pub fn accept_offer(env: Env, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.seller.require_auth();
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if s.status != Status::Rejected {
            return Err(Error::WrongStatus);
        }
        let lower = s
            .offer
            .get()
            .and_then(|o| o.lower_amount)
            .ok_or(Error::BadOffer)?;
        s.paid_to_seller = lower;
        pay(&env, &cfg, &cfg.seller, lower);
        st.master += s.plan.amount - lower;
        set_status(&env, &mut s, Status::PartPaid);
        finish(&env, &mut st);
        Ok(())
    }

    /// Seller returns the stage money to the master account.
    pub fn refund(env: Env, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        cfg.seller.require_auth();
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if !matches!(
            s.status,
            Status::Funded | Status::Review | Status::Rejected | Status::Disputed
        ) {
            return Err(Error::WrongStatus);
        }
        st.master += s.plan.amount;
        set_status(&env, &mut s, Status::Refunded);
        finish(&env, &mut st);
        Ok(())
    }

    /// Either party triggers the dispute terms after a rejection.
    pub fn dispute(env: Env, by: Address, id: u32) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if s.status != Status::Rejected {
            return Err(Error::WrongStatus);
        }
        s.buyer_settle = None;
        s.seller_settle = None;
        set_status(&env, &mut s, Status::Disputed);
        finish(&env, &mut st);
        Ok(())
    }

    /// A party proposes how much of a disputed stage the seller gets. When both
    /// propose the same amount it is paid and the rest goes to the master account.
    pub fn settle(env: Env, by: Address, id: u32, seller_amount: i128) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        let mut s = sync_stage(&env, &cfg, &mut st, id)?;
        if s.status != Status::Disputed {
            return Err(Error::WrongStatus);
        }
        if seller_amount < 0 || seller_amount > s.plan.amount {
            return Err(Error::BadAmount);
        }
        if by == cfg.buyer {
            s.buyer_settle = Some(seller_amount);
        } else {
            s.seller_settle = Some(seller_amount);
        }
        if s.buyer_settle == s.seller_settle {
            s.paid_to_seller = seller_amount;
            pay(&env, &cfg, &cfg.seller, seller_amount);
            st.master += s.plan.amount - seller_amount;
            set_status(&env, &mut s, Status::Settled);
        } else {
            save_stage(&env, &s);
        }
        finish(&env, &mut st);
        Ok(())
    }

    /// Anyone applies the time rules to a stage (silence, grace, freeze).
    pub fn tick(env: Env, id: u32) -> Result<Status, Error> {
        let (cfg, mut st) = load_active(&env)?;
        let s = sync_stage(&env, &cfg, &mut st, id)?;
        save_state(&env, &st);
        Ok(s.status)
    }

    /// Either party ends the project. No new stages; funded stages finish.
    pub fn end_project(env: Env, by: Address) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        if st.ended_at.is_some() {
            return Err(Error::Ended);
        }
        st.ended_at = Some(env.ledger().timestamp());
        st.pending = MaybePending::None;
        finish(&env, &mut st);
        Ok(())
    }

    /// A party proposes changes to unfunded stages. Replaces any pending proposal.
    pub fn propose_change(env: Env, by: Address, changes: Vec<Change>) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        if st.ended_at.is_some() {
            return Err(Error::Ended);
        }
        if changes.is_empty() {
            return Err(Error::NoChange);
        }
        check_changes(&env, &st, &changes)?;
        st.pending = MaybePending::Proposed(Pending { by, changes });
        finish(&env, &mut st);
        Ok(())
    }

    /// The other party approves the pending change; it is applied in full.
    pub fn approve_change(env: Env, by: Address) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        if st.ended_at.is_some() {
            return Err(Error::Ended);
        }
        let p = st.pending.get().ok_or(Error::NoChange)?;
        if p.by == by {
            return Err(Error::OwnChange);
        }
        check_changes(&env, &st, &p.changes)?;
        for c in p.changes.iter() {
            match c {
                Change::Add(plan) => {
                    save_stage(&env, &new_stage(st.next_id, plan));
                    st.stage_ids.push_back(st.next_id);
                    st.next_id += 1;
                }
                Change::Edit(id, plan) => {
                    let mut s = raw_stage(&env, id)?;
                    s.plan = plan;
                    save_stage(&env, &s);
                }
                Change::Delete(id) => {
                    env.storage().persistent().remove(&Key::Stage(id));
                    if let Some(i) = st.stage_ids.first_index_of(id) {
                        st.stage_ids.remove(i);
                    }
                }
            }
        }
        st.pending = MaybePending::None;
        finish(&env, &mut st);
        Ok(())
    }

    /// Either party withdraws or declines the pending change.
    pub fn cancel_change(env: Env, by: Address) -> Result<(), Error> {
        let (cfg, mut st) = load_active(&env)?;
        require_party(&cfg, &by)?;
        if st.pending.get().is_none() {
            return Err(Error::NoChange);
        }
        st.pending = MaybePending::None;
        finish(&env, &mut st);
        Ok(())
    }

    /// The agreement as it stands now, with time rules applied.
    pub fn info(env: Env) -> Info {
        let cfg = config(&env);
        let mut st = raw_state(&env);
        let now = env.ledger().timestamp();
        if st.ended_at.is_none() {
            st.ended_at = effective_end(&cfg.terms, &st, now);
            if st.ended_at.is_some() {
                st.pending = MaybePending::None;
            }
        }
        for id in st.stage_ids.iter() {
            if let Ok(s) = raw_stage(&env, id) {
                st.master += apply_timers(&cfg.terms, &s, now).2;
            }
        }
        Info { config: cfg, state: st }
    }

    /// Every stage as it stands now, with time rules applied.
    pub fn stages(env: Env) -> Vec<Stage> {
        let cfg = config(&env);
        let now = env.ledger().timestamp();
        let mut out = Vec::new(&env);
        for id in raw_state(&env).stage_ids.iter() {
            if let Ok(s) = raw_stage(&env, id) {
                out.push_back(apply_timers(&cfg.terms, &s, now).0);
            }
        }
        out
    }
}

fn check_changes(env: &Env, st: &State, changes: &Vec<Change>) -> Result<(), Error> {
    let mut count = st.stage_ids.len();
    for c in changes.iter() {
        match c {
            Change::Add(plan) => {
                valid_plan(env, &plan)?;
                count += 1;
            }
            Change::Edit(id, plan) => {
                valid_plan(env, &plan)?;
                if raw_stage(env, id)?.status != Status::Unfunded {
                    return Err(Error::WrongStatus);
                }
            }
            Change::Delete(id) => {
                if raw_stage(env, id)?.status != Status::Unfunded {
                    return Err(Error::WrongStatus);
                }
            }
        }
    }
    if count > MAX_STAGES {
        return Err(Error::TooManyStages);
    }
    Ok(())
}

#[cfg(test)]
mod test;
