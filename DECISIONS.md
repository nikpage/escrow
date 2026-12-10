# Decisions

## Dec 9, 2026 — Blockchain: Stellar only

Chose Stellar for the escrow contract, holding EURC or USDC issued by Circle on Stellar, because EURC is a MiCA-licensed euro stablecoin suited to Czech and EU users, contracts there are simpler to write and audit, and passkey wallets help with lost wallets. Rejected TON (main stablecoin is USDT, not MiCA-licensed, no known EURC; harder to secure contracts) and a TON + Stellar combination (two contracts, two audits, bridge risk); Telegram reach comes instead from a notification bot linking to the web app, since Telegram mini apps must use TON for anything on-chain. Cost to undo: rewrite and re-audit the contract on another chain and move any funds held; cheap before launch, expensive after.

## Dec 9, 2026 — Ramp and coin: MoonPay, USDC

Chose MoonPay as the fiat ramp and USDC on Stellar as the escrow coin, because MoonPay's own currency list (checked Dec 9, 2026) shows usdc_xlm live for buy and sell, at up to 1% each way by bank transfer with a €3.99 minimum fee. Rejected EURC for now: MoonPay lists eurc_xlm as suspended with no sell support, and Transak lists Stellar USDC for buy only. Cost to undo: low before launch (the contract takes the coin as a setting); euro users pay a currency exchange each way until a EURC ramp exists.

## Dec 9, 2026 — One contract per agreement

Chose to give each agreement its own contract, copied from one audited template with the deal's terms filled in, so each deal's money is held apart and a fault in one deal cannot reach another. Rejected one shared contract holding every deal, which pools all users' money in one place. Cost to undo: rewrite the contract and the app's set-up step; cheap before launch, and deals already running keep the template version they started on.

## Dec 9, 2026 — Sign-in: wallet only

Chose sign-in with the Stellar wallet alone for the test-network build, because every action already needs a wallet signature. Rejected email plus wallet for now, which adds accounts and passwords to build and secure. Cost to undo: low; adding email later links to the same wallets.
