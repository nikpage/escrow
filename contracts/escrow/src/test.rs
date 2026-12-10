#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Ledger,
    },
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Vec,
};

const DAY: u64 = 24 * 60 * 60;
const START: u64 = 1_000_000;

struct T<'a> {
    env: Env,
    c: EscrowClient<'a>,
    usdc: TokenClient<'a>,
    buyer: Address,
    seller: Address,
}

fn hash(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn terms(env: &Env, fixed: bool) -> Terms {
    Terms {
        agreement_hash: hash(env, 1),
        response_secs: 3 * DAY,
        fixed_dates: fixed,
        freeze_secs: 14 * DAY,
        seller_split_bps: 5_000,
        end_due: None,
        inactivity_secs: None,
        platform_limit_secs: 30 * DAY,
    }
}

fn plan(env: &Env, amount: i128, due_days: u64) -> StagePlan {
    StagePlan {
        amount,
        due: START + due_days * DAY,
        deposit: false,
        terms_hash: hash(env, 2),
    }
}

fn create<'a>(terms: Terms, stages: Vec<StagePlan>, env: Env) -> T<'a> {
    env.mock_all_auths();
    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &10_000);
    let id = env.register(
        Escrow,
        (buyer.clone(), seller.clone(), sac.address(), terms, stages),
    );
    T {
        c: EscrowClient::new(&env, &id),
        usdc: TokenClient::new(&env, &sac.address()),
        env,
        buyer,
        seller,
    }
}

fn new_env() -> Env {
    let env = Env::default();
    env.ledger().set_timestamp(START);
    env
}

/// Signed agreement, 1000 in master, stages of 100 (due day 10) and 200 (due day 20).
fn live<'a>(fixed: bool) -> T<'a> {
    let env = new_env();
    let stages = vec![&env, plan(&env, 100, 10), plan(&env, 200, 20)];
    let t = create(terms(&env, fixed), stages, env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.c.deposit(&1_000);
    t
}

impl<'a> T<'a> {
    fn at(&self, days: u64) {
        self.env.ledger().set_timestamp(START + days * DAY);
    }
    fn after(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }
    fn status(&self, id: u32) -> Status {
        self.c
            .stages()
            .iter()
            .find(|s| s.id == id)
            .unwrap()
            .status
    }
    fn master(&self) -> i128 {
        self.c.info().state.master
    }
    fn seller_bal(&self) -> i128 {
        self.usdc.balance(&self.seller)
    }
    fn offer(&self, lower: Option<i128>, fix: bool, fix_due: Option<u64>) -> Offer {
        Offer {
            lower_amount: lower,
            fix,
            fix_due,
            reason_hash: hash(&self.env, 3),
        }
    }
    fn delivered_and_rejected(&self, offer: Offer) {
        self.c.fund(&0);
        self.c.deliver(&0);
        self.c.reject(&0, &offer);
    }
}

// ---------- set up ----------

#[test]
fn goes_live_only_when_both_sign_the_right_agreement() {
    let env = new_env();
    let t = create(terms(&env, false), Vec::new(&env), env);
    assert_eq!(t.c.try_deposit(&10), Err(Ok(Error::NotActive)));
    assert_eq!(
        t.c.try_sign(&t.buyer, &hash(&t.env, 9)),
        Err(Ok(Error::WrongAgreement))
    );
    let stranger = Address::generate(&t.env);
    assert_eq!(
        t.c.try_sign(&stranger, &hash(&t.env, 1)),
        Err(Ok(Error::NotParty))
    );
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    assert_eq!(
        t.c.try_sign(&t.buyer, &hash(&t.env, 1)),
        Err(Ok(Error::AlreadySigned))
    );
    assert!(t.c.info().state.active_at.is_none());
    t.c.sign(&t.seller, &hash(&t.env, 1));
    assert_eq!(t.c.info().state.active_at, Some(START));
}

#[test]
#[should_panic(expected = "Error(Contract, #14)")]
fn project_with_due_date_needs_stages_at_signing() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.end_due = Some(START + 100 * DAY);
    create(tm, Vec::new(&env), env);
}

#[test]
#[should_panic(expected = "Error(Contract, #14)")]
fn split_over_100_percent_is_refused() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.seller_split_bps = 10_001;
    create(tm, Vec::new(&env), env);
}

// ---------- master account ----------

#[test]
fn buyer_deposits_and_withdraws_master_at_any_time() {
    let t = live(false);
    assert_eq!(t.master(), 1_000);
    assert_eq!(t.usdc.balance(&t.buyer), 9_000);
    t.c.withdraw(&400);
    // only the buyer can authorise a withdrawal
    assert_eq!(t.env.auths()[0].0, t.buyer);
    assert_eq!(t.master(), 600);
    assert_eq!(t.usdc.balance(&t.buyer), 9_400);
    assert_eq!(t.c.try_withdraw(&601), Err(Ok(Error::NoFunds)));
}

// ---------- funding ----------

#[test]
fn funding_locks_stage_money_from_master() {
    let t = live(false);
    t.c.fund(&0);
    assert_eq!(t.status(0), Status::Funded);
    assert_eq!(t.master(), 900);
    assert_eq!(t.c.try_withdraw(&901), Err(Ok(Error::NoFunds)));
    assert_eq!(t.c.try_fund(&0), Err(Ok(Error::WrongStatus)));
}

#[test]
fn cannot_fund_more_than_master() {
    let t = live(false);
    t.c.withdraw(&950);
    assert_eq!(t.c.try_fund(&0), Err(Ok(Error::NoFunds)));
}

#[test]
fn cannot_fund_after_due_date() {
    let t = live(false);
    t.at(10);
    assert_eq!(t.c.try_fund(&0), Err(Ok(Error::DuePassed)));
}

#[test]
fn deposit_stage_pays_seller_on_funding() {
    let env = new_env();
    let mut p = plan(&env, 50, 10);
    p.deposit = true;
    let t = create(terms(&env, false), vec![&env, p], env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.c.deposit(&1_000);
    t.c.fund(&0);
    assert_eq!(t.status(0), Status::Paid);
    assert_eq!(t.seller_bal(), 50);
    assert_eq!(t.master(), 950);
}

// ---------- deliver and review ----------

#[test]
fn deliver_then_accept_pays_seller() {
    let t = live(false);
    t.c.fund(&0);
    t.c.deliver(&0);
    assert_eq!(t.status(0), Status::Review);
    t.c.accept(&0);
    assert_eq!(t.status(0), Status::Paid);
    assert_eq!(t.seller_bal(), 100);
}

#[test]
fn buyer_can_accept_without_a_delivery() {
    let t = live(false);
    t.c.fund(&0);
    t.c.accept(&0);
    assert_eq!(t.seller_bal(), 100);
}

#[test]
fn buyer_silent_past_response_time_pays_seller() {
    let t = live(false);
    t.c.fund(&0);
    t.c.deliver(&0);
    t.after(3 * DAY - 1);
    assert_eq!(t.status(0), Status::Review);
    t.after(1);
    assert_eq!(t.status(0), Status::Paid);
    assert_eq!(t.seller_bal(), 0);
    assert_eq!(t.c.tick(&0), Status::Paid);
    assert_eq!(t.seller_bal(), 100);
    assert_eq!(
        t.c.try_reject(&0, &t.offer(Some(10), false, None)),
        Err(Ok(Error::WrongStatus))
    );
}

#[test]
fn target_date_undelivered_after_grace_returns_to_master() {
    let t = live(false);
    t.c.fund(&0);
    t.env.ledger().set_timestamp(START + 15 * DAY - 1);
    assert_eq!(t.status(0), Status::Funded);
    t.at(15);
    assert_eq!(t.status(0), Status::Refunded);
    assert_eq!(t.master(), 1_000);
    t.c.withdraw(&1_000);
    assert_eq!(t.usdc.balance(&t.buyer), 10_000);
}

#[test]
fn target_date_delivery_within_grace_counts() {
    let t = live(false);
    t.c.fund(&0);
    t.at(14);
    t.c.deliver(&0);
    t.at(16);
    t.c.accept(&0);
    assert_eq!(t.seller_bal(), 100);
}

#[test]
fn fixed_date_sends_stage_to_review_as_it_stands() {
    let t = live(true);
    t.c.fund(&0);
    t.at(10);
    assert_eq!(t.status(0), Status::Review);
    t.after(3 * DAY);
    assert_eq!(t.status(0), Status::Paid);
}

#[test]
fn seller_can_refund_at_any_time() {
    let t = live(false);
    t.c.fund(&0);
    t.c.refund(&0);
    assert_eq!(t.status(0), Status::Refunded);
    assert_eq!(t.master(), 1_000);
}

// ---------- rejection and offers ----------

#[test]
fn seller_accepts_lower_amount_rest_to_master() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(60), false, None));
    t.c.accept_offer(&0);
    assert_eq!(t.status(0), Status::PartPaid);
    assert_eq!(t.seller_bal(), 60);
    assert_eq!(t.master(), 940);
}

#[test]
fn fix_and_redeliver_returns_to_review() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(None, true, None));
    assert_eq!(t.c.try_accept_offer(&0), Err(Ok(Error::BadOffer)));
    t.c.deliver(&0);
    assert_eq!(t.status(0), Status::Review);
    t.c.accept(&0);
    assert_eq!(t.seller_bal(), 100);
}

#[test]
fn new_rejection_replaces_previous_offer() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(80), true, None));
    t.c.deliver(&0);
    t.c.reject(&0, &t.offer(Some(30), false, None));
    t.c.accept_offer(&0);
    assert_eq!(t.seller_bal(), 30);
}

#[test]
fn invalid_offers_are_refused() {
    let t = live(true);
    t.c.fund(&0);
    t.c.deliver(&0);
    let bad = [
        t.offer(None, false, None),                    // nothing offered
        t.offer(Some(100), false, None),               // not lower
        t.offer(Some(-1), false, None),                // negative
        t.offer(None, true, None),                     // fixed dates need a fix date
        t.offer(None, true, Some(START)),              // fix date in the past
        t.offer(Some(10), false, Some(START + 5 * DAY)), // date without a fix
    ];
    for o in bad.iter() {
        assert_eq!(t.c.try_reject(&0, o), Err(Ok(Error::BadOffer)));
    }
    t.c.reject(&0, &t.offer(Some(0), true, Some(START + 5 * DAY)));
}

#[test]
fn fixed_fix_date_sends_stage_back_to_review() {
    let t = live(true);
    t.delivered_and_rejected(t.offer(None, true, Some(START + 5 * DAY)));
    t.at(5);
    assert_eq!(t.status(0), Status::Review);
    t.after(3 * DAY);
    assert_eq!(t.status(0), Status::Paid);
}

#[test]
fn seller_silent_after_rejection_nothing_happens() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(50), true, Some(START + 5 * DAY)));
    t.at(29);
    assert_eq!(t.status(0), Status::Rejected);
}

// ---------- disputes ----------

#[test]
fn dispute_only_after_rejection() {
    let t = live(false);
    t.c.fund(&0);
    t.c.deliver(&0);
    assert_eq!(
        t.c.try_dispute(&t.seller, &0),
        Err(Ok(Error::WrongStatus))
    );
    t.c.reject(&0, &t.offer(Some(10), false, None));
    t.c.dispute(&t.buyer, &0);
    assert_eq!(t.status(0), Status::Disputed);
}

#[test]
fn freeze_ends_and_money_splits_per_terms() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.c.dispute(&t.seller, &0);
    t.after(14 * DAY - 1);
    assert_eq!(t.status(0), Status::Disputed);
    assert_eq!(t.c.try_accept(&0), Err(Ok(Error::WrongStatus)));
    t.after(1);
    assert_eq!(t.c.tick(&0), Status::Split);
    assert_eq!(t.seller_bal(), 50);
    assert_eq!(t.master(), 950);
}

#[test]
fn parties_settle_their_own_split_before_freeze_ends() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.c.dispute(&t.seller, &0);
    t.c.settle(&t.buyer, &0, &30);
    t.c.settle(&t.seller, &0, &80);
    assert_eq!(t.status(0), Status::Disputed);
    t.c.settle(&t.buyer, &0, &70);
    t.c.settle(&t.seller, &0, &70);
    assert_eq!(t.status(0), Status::Settled);
    assert_eq!(t.seller_bal(), 70);
    assert_eq!(t.master(), 930);
}

#[test]
fn settlement_after_freeze_is_too_late() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.c.dispute(&t.seller, &0);
    t.after(14 * DAY);
    assert_eq!(
        t.c.try_settle(&t.buyer, &0, &90),
        Err(Ok(Error::WrongStatus))
    );
}

#[test]
fn both_silent_after_rejection_starts_dispute_then_splits() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.after(30 * DAY);
    assert_eq!(t.status(0), Status::Disputed);
    t.after(14 * DAY);
    assert_eq!(t.c.tick(&0), Status::Split);
    assert_eq!(t.seller_bal(), 50);
}

#[test]
fn dispute_freezes_only_that_stage() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.c.dispute(&t.seller, &0);
    t.c.fund(&1);
    t.c.deliver(&1);
    t.c.accept(&1);
    assert_eq!(t.seller_bal(), 200);
}

// ---------- changing unfunded stages ----------

#[test]
fn stage_changes_need_both_parties() {
    let t = live(false);
    let changes = vec![
        &t.env,
        Change::Add(plan(&t.env, 300, 30)),
        Change::Edit(1, plan(&t.env, 250, 25)),
    ];
    t.c.propose_change(&t.buyer, &changes);
    assert_eq!(
        t.c.try_approve_change(&t.buyer),
        Err(Ok(Error::OwnChange))
    );
    assert_eq!(t.c.stages().len(), 2);
    t.c.approve_change(&t.seller);
    let s = t.c.stages();
    assert_eq!(s.len(), 3);
    assert_eq!(s.get(1).unwrap().plan.amount, 250);
    assert_eq!(s.get(2).unwrap().plan.amount, 300);
    assert_eq!(s.get(2).unwrap().id, 2);

    t.c.propose_change(&t.seller, &vec![&t.env, Change::Delete(2)]);
    t.c.cancel_change(&t.buyer);
    assert_eq!(t.c.try_approve_change(&t.buyer), Err(Ok(Error::NoChange)));
    t.c.propose_change(&t.seller, &vec![&t.env, Change::Delete(2)]);
    t.c.approve_change(&t.buyer);
    assert_eq!(t.c.stages().len(), 2);
}

#[test]
fn funded_stage_cannot_be_changed() {
    let t = live(false);
    t.c.fund(&0);
    assert_eq!(
        t.c.try_propose_change(&t.buyer, &vec![&t.env, Change::Delete(0)]),
        Err(Ok(Error::WrongStatus))
    );
    // funded after the proposal was made: approval is refused
    t.c.propose_change(&t.buyer, &vec![&t.env, Change::Edit(1, plan(&t.env, 5, 20))]);
    t.c.fund(&1);
    assert_eq!(
        t.c.try_approve_change(&t.seller),
        Err(Ok(Error::WrongStatus))
    );
}

// ---------- ending the project ----------

#[test]
fn ending_stops_new_stages_but_funded_ones_finish() {
    let t = live(false);
    t.c.fund(&0);
    t.c.end_project(&t.seller);
    assert_eq!(t.c.try_fund(&1), Err(Ok(Error::Ended)));
    assert_eq!(t.c.try_deposit(&1), Err(Ok(Error::Ended)));
    assert_eq!(
        t.c.try_propose_change(&t.buyer, &vec![&t.env, Change::Delete(1)]),
        Err(Ok(Error::Ended))
    );
    t.c.deliver(&0);
    t.c.accept(&0);
    assert_eq!(t.seller_bal(), 100);
    t.c.withdraw(&900);
    assert_eq!(t.usdc.balance(&t.buyer), 9_900);
}

#[test]
fn project_ends_by_itself_at_due_date() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.end_due = Some(START + 15 * DAY);
    let t = create(tm, vec![&env, plan(&env, 100, 10), plan(&env, 100, 20)], env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.c.deposit(&500);
    t.at(15);
    assert_eq!(t.c.info().state.ended_at, Some(START + 15 * DAY));
    assert_eq!(t.c.try_fund(&1), Err(Ok(Error::Ended)));
}

#[test]
fn project_ends_after_agreed_inactivity() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.inactivity_secs = Some(7 * DAY);
    let t = create(tm, vec![&env, plan(&env, 100, 20)], env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.at(6);
    t.c.deposit(&500); // activity resets the clock
    t.at(12);
    assert!(t.c.info().state.ended_at.is_none());
    t.at(13);
    assert_eq!(t.c.try_fund(&0), Err(Ok(Error::Ended)));
}

#[test]
fn platform_limit_ends_an_idle_project() {
    let t = live(false);
    t.at(29);
    assert!(t.c.info().state.ended_at.is_none());
    t.at(30);
    assert_eq!(t.c.try_fund(&1), Err(Ok(Error::Ended)));
    t.c.withdraw(&1_000);
}

// ---------- views ----------

#[test]
fn views_show_time_rules_before_anyone_ticks() {
    let t = live(false);
    t.c.fund(&0);
    t.at(15);
    assert_eq!(t.status(0), Status::Refunded);
    assert_eq!(t.master(), 1_000);
    // stored state catches up on the next action
    t.c.withdraw(&1_000);
    assert_eq!(t.master(), 0);
}

// ---------- gaps found by planting bugs (cargo mutants) ----------

fn many_plans(env: &Env, n: u32) -> Vec<StagePlan> {
    let mut v = Vec::new(env);
    for _ in 0..n {
        v.push_back(plan(env, 1, 10));
    }
    v
}

#[test]
fn agreement_storage_is_kept_alive_for_120_days() {
    let t = live(false);
    t.c.fund(&0);
    let (inst, stage) = t.env.as_contract(&t.c.address, || {
        (
            t.env.storage().instance().get_ttl(),
            t.env.storage().persistent().get_ttl(&Key::Stage(0)),
        )
    });
    assert_eq!(inst, 120 * 17_280);
    assert_eq!(stage, 120 * 17_280);
}

#[test]
fn constructor_refuses_bad_terms() {
    for case in 0..5u32 {
        let env = new_env();
        let mut tm = terms(&env, false);
        let mut stages = Vec::new(&env);
        match case {
            0 => tm.response_secs = 0,
            1 => tm.platform_limit_secs = 0,
            2 => stages = vec![&env, plan(&env, 0, 10)],
            3 => stages = vec![&env, StagePlan { due: START, ..plan(&env, 5, 1) }],
            _ => stages = many_plans(&env, MAX_STAGES + 1),
        }
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            create(tm.clone(), stages.clone(), env.clone());
        }));
        assert!(r.is_err(), "case {case} was accepted");
    }
}

#[test]
fn constructor_accepts_limits() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.seller_split_bps = 10_000;
    let t = create(tm, many_plans(&env, MAX_STAGES), env);
    assert_eq!(t.c.stages().len(), MAX_STAGES);
}

#[test]
fn signing_records_the_right_party() {
    let env = new_env();
    let t = create(terms(&env, false), Vec::new(&env), env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    let st = t.c.info().state;
    assert!(st.signed_buyer && !st.signed_seller);
}

#[test]
fn unsigned_agreement_never_ends_by_itself() {
    let env = new_env();
    let t = create(terms(&env, false), Vec::new(&env), env);
    t.at(100);
    assert!(t.c.info().state.ended_at.is_none());
}

#[test]
fn earliest_end_trigger_is_the_end_date() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.end_due = Some(START + 15 * DAY);
    let t = create(tm, vec![&env, plan(&env, 100, 10)], env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.at(40); // both the due date and the 30-day platform limit have passed
    assert_eq!(t.c.info().state.ended_at, Some(START + 15 * DAY));
}

#[test]
fn can_fund_with_exactly_the_master_balance() {
    let t = live(false);
    t.c.withdraw(&900);
    t.c.fund(&0);
    assert_eq!(t.master(), 0);
}

#[test]
fn refund_after_grace_is_dated_at_grace_end() {
    let t = live(false);
    t.c.fund(&0);
    t.at(20);
    let s = t.c.stages().get(0).unwrap();
    assert_eq!(s.since, START + 10 * DAY + GRACE_SECS);
}

#[test]
fn fixed_fix_date_waits_until_it_arrives() {
    let t = live(true);
    t.delivered_and_rejected(t.offer(None, true, Some(START + 5 * DAY)));
    t.env.ledger().set_timestamp(START + 5 * DAY - 1);
    assert_eq!(t.status(0), Status::Rejected);
}

#[test]
fn platform_limit_beats_a_later_fix_date() {
    let t = live(true);
    t.delivered_and_rejected(t.offer(None, true, Some(START + 40 * DAY)));
    t.at(30);
    assert_eq!(t.status(0), Status::Disputed);
}

#[test]
fn settlement_amount_must_be_within_the_stage() {
    let t = live(false);
    t.delivered_and_rejected(t.offer(Some(10), false, None));
    t.c.dispute(&t.seller, &0);
    assert_eq!(t.c.try_settle(&t.buyer, &0, &-1), Err(Ok(Error::BadAmount)));
    assert_eq!(t.c.try_settle(&t.buyer, &0, &101), Err(Ok(Error::BadAmount)));
    t.c.settle(&t.buyer, &0, &0);
    let s = t.c.stages().get(0).unwrap();
    assert_eq!((s.buyer_settle, s.seller_settle), (Some(0), None));
    t.c.settle(&t.buyer, &0, &100);
    t.c.settle(&t.seller, &0, &100);
    assert_eq!(t.seller_bal(), 100);
}

#[test]
fn two_stages_added_in_one_change_get_their_own_ids() {
    let t = live(false);
    t.c.propose_change(
        &t.buyer,
        &vec![&t.env, Change::Add(plan(&t.env, 1, 30)), Change::Add(plan(&t.env, 2, 30))],
    );
    t.c.approve_change(&t.seller);
    let ids: std::vec::Vec<u32> = t.c.stages().iter().map(|s| s.id).collect();
    assert_eq!(ids, [0, 1, 2, 3]);
    assert_eq!(t.c.stages().get(3).unwrap().plan.amount, 2);
}

#[test]
fn changes_cannot_exceed_the_stage_limit() {
    let env = new_env();
    let t = create(terms(&env, false), many_plans(&env, MAX_STAGES - 1), env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    let one = vec![&t.env, Change::Add(plan(&t.env, 1, 30))];
    let two = vec![&t.env, Change::Add(plan(&t.env, 1, 30)), Change::Add(plan(&t.env, 1, 30))];
    assert_eq!(t.c.try_propose_change(&t.buyer, &two), Err(Ok(Error::TooManyStages)));
    t.c.propose_change(&t.buyer, &one);
}

#[test]
fn changes_with_bad_stages_are_refused() {
    let t = live(false);
    assert_eq!(
        t.c.try_propose_change(&t.buyer, &vec![&t.env, Change::Add(plan(&t.env, 0, 30))]),
        Err(Ok(Error::BadAmount))
    );
    t.at(5);
    assert_eq!(
        t.c.try_propose_change(&t.buyer, &vec![&t.env, Change::Edit(1, plan(&t.env, 5, 5))]),
        Err(Ok(Error::BadDate))
    );
}

#[test]
fn storage_life_is_renewed_once_under_60_days_left() {
    let t = live(false);
    t.c.fund(&0);
    t.env.ledger().with_mut(|l| l.sequence_number += 61 * 17_280);
    t.c.deliver(&0);
    let (inst, stage) = t.env.as_contract(&t.c.address, || {
        (
            t.env.storage().instance().get_ttl(),
            t.env.storage().persistent().get_ttl(&Key::Stage(0)),
        )
    });
    assert_eq!(inst, 120 * 17_280);
    assert_eq!(stage, 120 * 17_280);
}

#[test]
fn earliest_end_trigger_wins_whatever_its_kind() {
    let env = new_env();
    let mut tm = terms(&env, false);
    tm.end_due = Some(START + 100 * DAY);
    let t = create(tm, vec![&env, plan(&env, 100, 10)], env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.at(120); // platform limit (day 30) came before the due date (day 100)
    assert_eq!(t.c.info().state.ended_at, Some(START + 30 * DAY));
}

/// Worst case at the stage limit: every stage's timer pays out inside one withdrawal.
/// Must stay inside testnet's per-transaction limits (read Dec 10, 2026):
/// 400M instructions, 40 MiB memory, 200 reads, 200 writes, 132,096 write bytes, 16,384 event bytes.
#[test]
fn withdrawal_fits_one_transaction_at_the_stage_limit() {
    let env = new_env();
    let t = create(terms(&env, true), many_plans(&env, MAX_STAGES), env);
    t.c.sign(&t.buyer, &hash(&t.env, 1));
    t.c.sign(&t.seller, &hash(&t.env, 1));
    t.c.deposit(&1_000);
    for id in 0..MAX_STAGES {
        t.c.fund(&id);
    }
    t.at(30); // every stage went to review at day 10 and was paid by silence
    t.env.cost_estimate().budget().reset_unlimited();
    t.c.withdraw(&1);
    let r = t.env.cost_estimate().resources();
    assert_eq!(t.seller_bal(), MAX_STAGES as i128);
    std::println!("{r:?}");
    assert!(r.instructions < 200_000_000, "instructions {}", r.instructions);
    assert!(r.mem_bytes < 20 * 1024 * 1024, "memory {}", r.mem_bytes);
    assert!(r.disk_read_entries + r.memory_read_entries < 100, "reads");
    assert!(r.write_entries < 100, "writes {}", r.write_entries);
    assert!(r.write_bytes < 66_000, "write bytes {}", r.write_bytes);
    assert!(r.contract_events_size_bytes < 8_192, "events {}", r.contract_events_size_bytes);
}
