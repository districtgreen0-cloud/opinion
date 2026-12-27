-- Public profile: name, bio and social links (shown on the profile card)
ALTER TABLE accounts ADD COLUMN first_name TEXT;
ALTER TABLE accounts ADD COLUMN last_name TEXT;
ALTER TABLE accounts ADD COLUMN bio TEXT;
ALTER TABLE accounts ADD COLUMN socials TEXT; -- JSON {instagram,x,youtube,tiktok,linkedin,website}
