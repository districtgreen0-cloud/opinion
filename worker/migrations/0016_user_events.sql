-- Events people create inside OPINION (Luma-style): host, time window, place or virtual link, options.
CREATE TABLE IF NOT EXISTS user_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  host_handle TEXT NOT NULL,
  host_avatar TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT 'minimal',
  cover_key TEXT,                       -- R2 key of an uploaded cover image (else the theme draws the cover)
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  tz TEXT NOT NULL DEFAULT 'UTC',
  venue TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  virtual_url TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  price_usdc REAL NOT NULL DEFAULT 0,
  require_approval INTEGER NOT NULL DEFAULT 0,
  capacity INTEGER,                     -- NULL = unlimited
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS user_events_geo ON user_events (lat, lng);
CREATE INDEX IF NOT EXISTS user_events_host ON user_events (account_id, starts_at);
CREATE INDEX IF NOT EXISTS user_events_time ON user_events (starts_at);

CREATE TABLE IF NOT EXISTS event_guests (
  event_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('going', 'pending', 'waitlist', 'declined')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, account_id)
);
CREATE INDEX IF NOT EXISTS event_guests_account ON event_guests (account_id, status);
