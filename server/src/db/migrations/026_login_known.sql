-- Networks and browsers where a user signed in before (hashes only). Password guesses from other places share one limit.
CREATE TABLE login_known (id TEXT PRIMARY KEY, seen_at TEXT NOT NULL);
