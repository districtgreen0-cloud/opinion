-- ZK relay hardening (proved in verify/OpinionVerify/ZkChat):
-- signed requests already used (replay guard, kept for the 5-minute signature window)
CREATE TABLE IF NOT EXISTS zk_seen (k TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS zk_seen_at ON zk_seen (at);
-- one-time ECDH challenges: proof that a device holds an identity key before a signing key is attached
CREATE TABLE IF NOT EXISTS zk_challenges (id TEXT PRIMARY KEY, priv TEXT NOT NULL, at INTEGER NOT NULL);
