-- ZK Chat request signing: each device identity also has an ECDSA P-256 signing key (public half here).
-- Once a key has sig_pub, every room change / message / call signal sent as that fp must carry a valid signature.
ALTER TABLE zk_keys ADD COLUMN sig_pub TEXT;
