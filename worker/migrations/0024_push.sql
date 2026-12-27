-- Web Push subscriptions (one per browser / installed app), tied to a ZK Chat identity of the account.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  fp TEXT NOT NULL,
  account_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_fp ON push_subs (fp);
