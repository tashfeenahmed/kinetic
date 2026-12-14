-- Reddit projects can scan on their own (first scan included) or only when someone clicks "Scan now".
-- Mail that is not a campaign reply is labelled "unrelated" from now on (no change to existing mail).
ALTER TABLE reddit_projects ADD COLUMN auto_scan INTEGER NOT NULL DEFAULT 1;
