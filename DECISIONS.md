# Decisions

## Dec 10, 2026 — Blockchain: Stellar

Chose Stellar because it is the only chain where EURC can be both bought and sold for euros (Ramp Network, checked Dec 10, 2026), so euro users pay no currency exchange, and its contracts are written in Rust, which rules out some classes of bugs by design; measured costs on the live network are a one-time template upload of 40.7 XLM, template rent of about 124 XLM a year (paid by us), and per deal about 2 XLM plus 0.73 XLM per stage for deals under 120 days, with longer deals paying extensions. Rejected Base and other EVM chains (Arc, Ethereum, Avalanche, World Chain, Ink, Cronos, Plasma), which cost a fraction of a cent per deal with no rent and carry EURC and USDC, but have no EURC ramp, use Solidity, and Base's single operator can halt the chain; also rejected Solana (refundable deposits about $47 for the program and $0.18 per deal, no EURC ramp), TON (no USDC or EURC, only USDT, which is not authorised under MiCA), Bitcoin side chains (no Circle coins), and a TON + Stellar combination (bridge risk); Telegram reach comes from a notification bot linking to the web app. Cost to undo: rewrite and re-audit the contract in Solidity, cheap before launch; Ramp also sells and buys USDC on Base and Ethereum, so an EVM version can be added later as a second chain without changing the ramp.

## Dec 10, 2026 — Ramp and coin: Ramp Network, EURC and USDC

Chose Ramp Network as the fiat ramp and EURC on Stellar as the main escrow coin, with USDC on Stellar as the second, because Ramp's live asset lists (checked Dec 10, 2026) show both coins on Stellar enabled for buying and selling, paying out to bank accounts in EUR by SEPA and in CZK; fees are 0.99–3.9% to buy (minimum €2.49) and 2% to sell (minimum €1.99, waived for sales started in Ramp's own app). Rejected MoonPay, which lists EURC on Stellar as suspended with no selling, so euro users would pay a currency exchange each way through USDC. Cost to undo: low; the contract takes the coin as a setting and the ramp is only linked from the app.

## Dec 9, 2026 — One contract per agreement

Chose to give each agreement its own contract, copied from one audited template with the deal's terms filled in, so each deal's money is held apart and a fault in one deal cannot reach another. Rejected one shared contract holding every deal, which pools all users' money in one place. Cost to undo: rewrite the contract and the app's set-up step; cheap before launch, and deals already running keep the template version they started on.

## Dec 9, 2026 — Sign-in: wallet only

Chose sign-in with the Stellar wallet alone for the test-network build, because every action already needs a wallet signature. Rejected email plus wallet for now, which adds accounts and passwords to build and secure. Cost to undo: low; adding email later links to the same wallets.

## Dec 10, 2026 — Web app host and database: Cloudflare Workers + D1

Chose Cloudflare Workers to serve the web app and Cloudflare D1 to store agreements, because it is one vendor for both, free while on the test network (500 MB per database, daily read and write caps) and $5 a month for the account once live traffic needs the paid plan. Rejected Vercel with a separate Postgres host (two vendors, and Vercel's free plan bars commercial use). Cost to undo: low; D1 is SQLite, so agreements export and move to another host in a few hours, and the app code is standard web code.

## Dec 10, 2026 — Wallet: Freighter; passkeys deferred

Chose to keep Freighter as the only wallet, because users hold their own keys and nothing about their access depends on us. Rejected passkey smart wallets (OpenZeppelin Smart Account Kit) for now: a passkey only works on the domain that created it, so every wallet would need a backup key, and either users must keep it safe (the burden passkeys remove) or we hold it, which adds a key we must protect. Cost to undo: low; the contract already accepts passkey wallet addresses, so passkeys can be added later as a second way to sign without changing deals.
