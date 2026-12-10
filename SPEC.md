# Two-Party Milestone Escrow — Spec

Oct 27, 2026 · @Nik · Updated Dec 9, 2026

## How it works

A deal is a master agreement with stages under it. The master account shows the seller the money exists; the stage is where the escrow binds. The aim is to share the risk a contractor carries today (work first, invoice, wait 10–90 days), not to remove it. Keep each stage small enough to lose, and don't enter a project with someone you distrust.

The parties will talk by phone and message as usual; the app records what they agree and holds the money.

The diagrams below are part of this spec. Any change to this section changes them in the same edit.

### 1. Set up the agreement

Buyer and seller agree the deal offline and enter it in the app.

**Master terms** (apply to every stage):

- Project goal and project definition of done, or open-ended.
- Both parties' wallets.
- Dispute terms: freeze period and split.
- Response time: how long the buyer has to answer a delivery. Default 72 hours.
- Dates: targets (default) or fixed. A target date has a 5-day grace period; a fixed date has none. Both are covered under step 3 and step 4.
- How the project ends: a due date, or auto-close after a set number of days with no activity. Optional.

**Each stage:** what is delivered, its definition of done, the amount, the due date. Up to 20 stages per agreement.

Stages can be set at signing or added later. A project with a defined end needs them at signing. Unfunded stages can be changed, added or deleted at any time, with both parties signing the change: plans change. A funded stage changes only through the steps below.

A non-refundable deposit is a stage that is paid to the seller as soon as it is funded. A "hold until" deposit is an ordinary stage (for example "hold the car until Friday") that the silence rule pays out.

Both sign with their wallets. Nothing can be deposited or funded until both have signed.

### 2. Run the agreement

1. **Master account.** The buyer deposits into it. It stays under the buyer's control: they can withdraw at any time, and the seller sees the balance. It proves the money exists; it does not lock it. On a small project the buyer may put in 100%.
2. **Fund a stage.** The buyer moves the stage amount from the master account into the stage, where it is locked. Normally a stage is funded just before work on it starts, after the previous one is accepted. The parties may fund several stages ahead, at their own risk. A stage cannot be funded once its due date has passed: change the date first.
3. **Deliver.** The seller delivers and marks the stage done. With fixed dates, the stage goes to review as it stands when its due date arrives. With target dates, if the seller has delivered nothing 5 days after the due date, the stage money goes back to the master account. Instead of delivering, the seller can refund the stage to the master account at any time.
4. **Review.** The buyer accepts and the stage is paid to the seller. The buyer can accept a funded stage at any time, even before a delivery (for example at a handover). Or the buyer rejects, stating what is wrong, and makes an offer: a lower amount, a fix, or either one for the seller to choose. A fix has a new delivery date: required with fixed dates, optional otherwise. Each rejection replaces the previous offer. The seller then:
   - fixes and delivers again, back to review (no limit on rounds; with fixed dates, the stage goes to review as it stands when the fix date arrives);
   - accepts the lower amount: it is paid, the rest goes back to the master account;
   - refunds the stage to the master account; or
   - triggers the dispute terms. The buyer can trigger them too, at any point after a rejection.
5. **Dispute.** The stage money is frozen for the freeze period, then split per the dispute terms; the buyer's share goes back to the master account. The parties can settle on their own split at any time before then. Only that stage is frozen: the parties can carry on with further stages or end the project.

**Silence rules.**

- Buyer silent past the response time after any delivery: the stage is accepted and paid.
- Seller has delivered nothing 5 days after a target due date: the stage money goes back to the master account.
- Seller silent after a rejection: nothing happens automatically. The buyer can trigger the dispute terms.
- Both silent after a rejection past the platform inactivity limit (30 days, a platform setting): the dispute terms start.

**Ending the project.**

- The project ends when its definition of done is met, or when either party ends it formally. The buyer can also end it by not funding the next stage, the seller by not delivering.
- It ends by itself at the project due date or after the agreed days of inactivity, if the master terms set one. A platform-wide inactivity limit applies as a backstop.
- Ending stops new stages. Stages already funded finish under the rules above. The master balance stays with the buyer.

### To decide later

- Lost or compromised wallet: how a party replaces it.
- More than 20 stages per agreement: possible by limiting how many stages can be funded ahead (for example 5), since 20 is set by how many stages can pay out in one transaction.

### Diagram: set up

```mermaid
flowchart TD
    A(["Buyer and seller agree the deal offline"]) --> B["Master terms<br/>goal and definition of done, or open-ended<br/>wallets, dispute terms, response time (default 72h)<br/>dates target (5-day grace) or fixed, how the project ends"]
    B --> C["Stage n<br/>deliverable, definition of done, amount, due date"]
    C --> D{"Another stage now?"}
    D -- Yes --> C
    D -- "No (more can be added later)" --> E["Both sign with their wallets"]
    E --> F(["Agreement live"])
```

### Diagram: run the project

```mermaid
flowchart TD
    S(["Agreement live"]) --> M["Master account<br/>buyer deposits or withdraws any time<br/>seller sees balance"]
    M --> P{"Next stage?"}
    P -- "Buyer funds it from master" --> R["Stage runs<br/>see stage diagram"]
    R -- "Accepted, or in dispute and the parties carry on" --> P
    P -- "Plan changes" --> C["Unfunded stages changed, added or deleted<br/>both sign"]
    C --> P
    P -- "Definition of done met, either party ends it,<br/>buyer stops funding, seller stops delivering,<br/>due date or inactivity auto-close" --> E(["Project ended<br/>no new stages, funded stages finish<br/>master balance stays with buyer"])
```

### Diagram: one stage

```mermaid
stateDiagram-v2
    state "Funded, money locked" as Funded
    state "Delivered, in review" as Review
    state "Rejected with offer" as Rejected
    state "Disputed, money frozen" as Disputed
    state "Paid to seller" as Paid
    state "Lower amount paid, rest to master" as PartPaid
    state "Refunded to master" as Refunded
    state "Split per dispute terms" as Split
    state "Paid per own settlement" as Settled

    [*] --> Funded: buyer moves stage amount from master
    Funded --> Paid: deposit stage, paid on funding, or buyer accepts
    Funded --> Review: seller delivers, or fixed due date arrives
    Funded --> Refunded: seller refunds, or nothing delivered 5 days after target date
    Review --> Paid: buyer accepts, or silent past response time
    Review --> Rejected: buyer rejects, offers lower amount and/or fix
    Review --> Refunded: seller refunds
    Rejected --> Review: seller fixes and delivers, or fixed fix date arrives
    Rejected --> Paid: buyer accepts
    Rejected --> PartPaid: seller accepts lower amount
    Rejected --> Refunded: seller refunds
    Rejected --> Disputed: either party triggers, or both silent past platform limit
    Disputed --> Settled: parties agree own split before freeze ends
    Disputed --> Split: freeze period ends
    Disputed --> Refunded: seller refunds
    Paid --> [*]
    PartPaid --> [*]
    Refunded --> [*]
    Split --> [*]
    Settled --> [*]
```

## Examples

**Workshop:** client funds the stage with the fee before the workshop; trainer delivers; client accepts and the fee is released the same day instead of 60 days later.

**Used car:** buyer puts the full price in the master account to show it's real and funds a small deposit stage that pays the seller at once to hold the car; at the test drive and handover the buyer funds the final stage and accepts it.

## Technology

Stellar smart contract holding the money in EURC (or USDC), signed with standard Stellar wallets. Users move money in and out through Ramp Network by bank transfer. A deal under 120 days costs about 2 XLM plus 0.73 XLM per stage in network fees, almost all of it storage rent; longer deals also pay to extend storage. The template costs us 40.7 XLM to upload and about 124 XLM a year in rent. The app stores the agreement text; the contract stores its fingerprint, the money and the rules.

Each agreement gets its own contract, copied from one tested and audited template; the app fills in the terms but never changes the code. The template runs unchanged on the Stellar test network and the real one. Time rules (silence, grace, freeze, inactivity) take effect at their exact time, and the money moves the next time anyone, including the app, touches the stage.

People sign in with their Stellar wallet only.

The current template on the Stellar test network is `bd47b01ad3317d64aa18319b65b302cdcdb01cc82e6455c6cb638959333321b1`.

## Option to investigate: bank-transfer version (no crypto)

Replace the smart contract with a licensed payment provider that holds the money. The app stores the agreement and tells the provider when to release, freeze or split. No licence of our own is needed; holding users' money ourselves would need one.

- **Stripe Connect:** no monthly fee; $2 per monthly active account, 0.25% + 25¢ per payout. Accepts euro bank transfers. Can hold funds up to about 6 months.
- **Mangopay:** can hold funds for any length of time; a bank account number per user; platform fee from €249 a month.
- Provider fees are charged to us and passed on to users in our fee.
- Bank transfers avoid card chargebacks; card payments can be reversed after we release the money.
- Rough minimum deal on Stripe: about $50 (estimate).
- Not viable: notaries (fee fixed by law, notary must take part in each deal) and lawyers (about 5–15k Kč per deal).

To check:

1. Koruna (CZK) support at either provider.
2. Stripe's bank-transfer fee.
3. Whether holding funds for 30+ days adds cost; Stripe returns money left unapplied in a customer balance after 75 days.
4. Whether the provider approves our escrow use case.

## Option to investigate: own ČNB small-scale payment licence (PPSMR)

Hold the money ourselves under a ČNB licence for a small-scale payment service provider (poskytovatel platebních služeb malého rozsahu), with no Stripe or other provider. Get the licence once; after that, payouts run automatically from our own bank account through the bank's API.

- Czech Republic only.
- Volume limit: average monthly transactions over the last 12 months must stay under €3M.
- ČNB application fee: 10,000 Kč. No minimum starting capital.
- Requirements: trustworthy and qualified management, an AML programme, a separate account for clients' money, regular reports to ČNB.

Added Dec 6, 2026.

## Build steps

1. Smart contract, tested on the Stellar test network.
2. Web app: create and sign agreement, deposit, deliver, accept/reject with offers, refund, dispute and silence timers, notifications.
3. Independent security review of the contract.
4. Launch with low limits per contract, then raise them.
