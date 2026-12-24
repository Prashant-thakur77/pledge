-- The public lists leave out our load tests, which are nearly all of the table. With a mark on each of them and
-- an index, a list reads only the invoices it shows.
ALTER TABLE records ADD COLUMN load INTEGER NOT NULL DEFAULT 0;
CREATE INDEX records_by_load ON records (load, registered_at);
CREATE INDEX records_by_seller_age ON records (seller, registered_at);
CREATE INDEX records_by_owner_age ON records (owner, registered_at);
CREATE INDEX records_signed ON records (registered_at) WHERE level = 3 AND test_key = 0;
DROP INDEX records_by_seller;
DROP INDEX records_by_owner;

-- Gifts of test money that one visitor asked for on one day. The visitor is a hash, and yesterday's rows are removed.
CREATE TABLE gifts (visitor TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (visitor, day));
