-- Who has signed the agreement on its contract, as last read from the network.
ALTER TABLE agreements ADD COLUMN signed_buyer  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agreements ADD COLUMN signed_seller INTEGER NOT NULL DEFAULT 0;
