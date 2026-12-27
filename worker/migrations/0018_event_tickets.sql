-- One ticket per approved guest per event. The code is the secret in the QR (and in the wallet passes).
CREATE TABLE IF NOT EXISTS event_tickets (
  code TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  emailed_at INTEGER,
  checked_in_at INTEGER,
  UNIQUE (event_id, account_id)
);
CREATE INDEX IF NOT EXISTS event_tickets_account ON event_tickets (account_id);
