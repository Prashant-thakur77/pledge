-- Financed invoices whose payment record the service keeps up to date in the
-- passport contract. Load-test invoices are left out.
CREATE TABLE IF NOT EXISTS watch (
  key TEXT PRIMARY KEY,
  -- The record's status when the passport last read it; -1 before the first reading.
  status INTEGER NOT NULL,
  -- Whether a reading saw it open after its due date.
  late INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  at TEXT,
  tx TEXT
);
