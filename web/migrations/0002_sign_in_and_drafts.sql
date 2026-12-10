-- Wallet sign-in: the app sends a one-time message, the wallet signs it.
CREATE TABLE sign_in_challenges (
  nonce      TEXT PRIMARY KEY,
  address    TEXT NOT NULL,
  message    TEXT NOT NULL,
  expires_at INTEGER NOT NULL  -- unix seconds
);

-- Signed-in browsers. Only a SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  address    TEXT NOT NULL,
  expires_at INTEGER NOT NULL  -- unix seconds
);

-- Who entered the agreement, and where it is: draft until both parties sign.
ALTER TABLE agreements ADD COLUMN created_by TEXT NOT NULL DEFAULT '';
ALTER TABLE agreements ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';
