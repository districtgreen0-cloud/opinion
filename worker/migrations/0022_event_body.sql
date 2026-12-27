-- Ticket body: the theme around the ticket image (rendered on the host's device). art_key = the whole ticket picture.
ALTER TABLE user_events ADD COLUMN body_key TEXT;
