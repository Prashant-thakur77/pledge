-- Amounts are TEXT: contract amounts are wider than SQLite integers.
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  key TEXT,
  tx TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX events_by_key ON events (key, id);

CREATE TABLE records (
  key TEXT PRIMARY KEY,
  seller TEXT NOT NULL,
  level INTEGER NOT NULL,
  jurisdiction INTEGER NOT NULL,
  face TEXT NOT NULL,
  currency TEXT NOT NULL,
  test_key INTEGER NOT NULL,
  status INTEGER NOT NULL,
  offered INTEGER NOT NULL,
  owner TEXT,
  token TEXT,
  advance TEXT NOT NULL,
  owed TEXT NOT NULL,
  paid TEXT NOT NULL,
  external INTEGER NOT NULL,
  registered_at TEXT NOT NULL,
  last_event TEXT NOT NULL,
  -- Read once from the ledger, because events do not carry them.
  buyer_ref TEXT,
  issued INTEGER,
  due INTEGER
);
CREATE INDEX records_by_seller ON records (seller);
CREATE INDEX records_by_owner ON records (owner);
CREATE INDEX records_by_buyer ON records (buyer_ref);
CREATE INDEX records_by_age ON records (registered_at);

CREATE TABLE bindings (id TEXT PRIMARY KEY, account TEXT, last_event TEXT NOT NULL);
CREATE INDEX bindings_by_account ON bindings (account);

-- Calls that the contract refused, as reproduced by this service.
CREATE TABLE blocked (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  fn TEXT NOT NULL,
  code INTEGER NOT NULL,
  key TEXT
);
CREATE INDEX blocked_by_age ON blocked (at);

-- A seller asking a buyer to acknowledge a debt.
CREATE TABLE ack_requests (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  buyer TEXT NOT NULL,
  seller TEXT NOT NULL,
  claim TEXT NOT NULL
);
CREATE INDEX ack_requests_by_buyer ON ack_requests (buyer);

CREATE TABLE faucet (account TEXT PRIMARY KEY, at TEXT NOT NULL, tx TEXT NOT NULL);
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
