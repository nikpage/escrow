# Escrow — codebase notes

Product and rules: `SPEC.md`. Locked choices and their costs: `DECISIONS.md`. There is no `PRODUCT.md` yet.

## What exists

- `contracts/escrow/` — the Stellar (Soroban, soroban-sdk 29) template contract. Each agreement gets its own instance; the app fills in terms through the constructor and never changes the code. `src/lib.rs` holds the rules, `src/test.rs` one test per spec rule.
- `web/` — the web app (SPEC.md "Build steps", step 2), in progress: a Cloudflare Worker serving a React app, with agreements in Cloudflare D1 (DECISIONS.md). Built so far: wallet sign-in; creating, listing and viewing agreements; signing them, which creates each agreement's contract on testnet. `src/worker/` is the server and API, `src/client/` the pages, `src/shared/terms.ts` the agreement terms and their checks (used by both the form and the server, and kept in line with the contract's own checks), `migrations/` the database tables, `test/` the tests, run inside Cloudflare's local runtime against a real local D1.
- Contracts: `src/shared/chain.ts` maps a saved agreement to the contract's constructor arguments and fingerprints (agreement and stage hashes over canonical JSON; a date means 23:59:59 UTC that day; amounts in 7-decimal units). The browser builds and sends transactions through Freighter (`src/client/contract.ts`, loaded only when signing); the server never trusts the browser: `POST /api/agreements/:id/sync` reads the contract back from Stellar RPC (`src/worker/chain.ts`, read-only simulations) and attaches it only if its code is our template and its parties, currency, terms and stages match. Browser code must not use Node's `Buffer` (`test/browser-safe.test.ts`).
- Sign-in: Freighter signs a one-time message (SEP-53) and the server checks it in `src/worker/sep53.ts`, which is tested against SEP-53's published test vectors; `@stellar/stellar-base` has no SEP-53 helper. Sessions are a cookie whose SHA-256 is stored in D1.

## Tools

Rust, the Stellar CLI and cargo-mutants live in `~/.cargo/bin`, which non-interactive shells do not have on PATH: prefix commands with `export PATH=$HOME/.cargo/bin:$PATH`, and give Nik `~/.cargo/bin/stellar` in full when he runs a `!` command.

```
cargo test                 # all contract tests
stellar contract build     # builds target/wasm32v1-none/release/escrow.wasm
cargo mutants -j 4         # plants bugs; every one must be caught
```

cargo-mutants has two known survivors that change no behaviour: `effective_end` `<` → `<=` (ties pick the same date) and `pay` `>` → `>=` (a zero payment). Any other survivor needs a test.

Web app, from `web/`:

```
npm run dev                # local database tables, then the app at http://localhost:5173
npm test                   # API tests
npm run typecheck
```

- `@cloudflare/vite-plugin` stays on 1.x: 2.x drops `wrangler.jsonc` for a new `cloudflare.config.ts` that wrangler and the test runner do not read yet.
- `compatibility_date` in `wrangler.jsonc` must not be newer than the test runner's bundled runtime supports, or the tests fail to start.
- `web/.npmrc` sets `legacy-peer-deps`: npm 10 crashes ("edgesOut") resolving vitest 4's optional peers without it.

## Testnet

- Nik's funded testnet identity is `nik-test`. Nik runs every upload or deploy; give him the command.
- Upload a new template: `stellar contract upload --wasm target/wasm32v1-none/release/escrow.wasm --source nik-test --network testnet`. The current template ID is in SPEC.md "Technology"; update it there on every upload.

## Limits and costs

- `MAX_STAGES` (20) is set by Stellar's per-transaction limits: a withdrawal settles every stage's timers at once, and 20 payouts use about half the 16 KB event limit. The test `withdrawal_fits_one_transaction_at_the_stage_limit` fails if that stops fitting; rerun it after any change to stored data or events.
- Extending the instance's storage also extends the template code's storage. The platform keeps the template's storage above 60 days so no user transaction pays the template's rent.
- Cost per deal is almost all storage rent, proportional to bytes stored (about 0.5 KB per stage). Measure costs by dry run, never by sending: build with `--build-only`, then `stellar tx simulate`. Live-network figures need `--rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"` and an existing live account as `--source`.

## Runs on Nik's machine

Nothing runs automatically.
