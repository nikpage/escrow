-- One row per agreement. The full terms live here; the agreement's own
-- contract on Stellar stores only their fingerprint, the money and the rules.
CREATE TABLE agreements (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  buyer_wallet  TEXT NOT NULL,
  seller_wallet TEXT NOT NULL,
  terms         TEXT NOT NULL,  -- JSON: master terms and stages
  contract_id   TEXT,           -- set once the agreement's contract exists on Stellar
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX agreements_buyer  ON agreements (buyer_wallet);
CREATE INDEX agreements_seller ON agreements (seller_wallet);
