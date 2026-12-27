-- Colours pulled from the uploaded cover (or the theme) → generated ticket art. JSON array of "#rrggbb".
ALTER TABLE user_events ADD COLUMN palette TEXT;
-- Host invites / stamped tickets sent by email (dedupe + daily limits).
CREATE TABLE IF NOT EXISTS event_invites (
  event_id TEXT NOT NULL,
  email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('invite', 'ticket')),
  host_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, email, kind)
);
CREATE INDEX IF NOT EXISTS event_invites_host ON event_invites (host_id, created_at);
