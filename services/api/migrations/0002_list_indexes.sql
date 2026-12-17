-- The desks list offered invoices and invoices by state; without these, each list reads the whole table.
CREATE INDEX IF NOT EXISTS records_offered ON records (registered_at) WHERE offered = 1;
CREATE INDEX IF NOT EXISTS records_by_status ON records (status, registered_at);
