-- Event crew chat (shared between host and guests) + when a guest's status last changed (approve / decline → guest inbox).
CREATE TABLE IF NOT EXISTS event_messages (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS event_messages_event ON event_messages (event_id, created_at);
CREATE INDEX IF NOT EXISTS event_messages_time ON event_messages (created_at);
ALTER TABLE event_guests ADD COLUMN updated_at INTEGER;
