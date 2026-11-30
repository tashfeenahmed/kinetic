-- Reddit section: projects scan subreddits (through the Companion extension in logged-in
-- browsers), score posts that ask for what the project offers, and draft replies a person posts by hand.

CREATE TABLE reddit_projects (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- What the project offers, in plain words (used to judge fit and to write replies).
  offers TEXT NOT NULL DEFAULT '',
  -- JSON array of phrases that signal a need ("looking for someone to automate", "n8n"...).
  keywords TEXT NOT NULL DEFAULT '[]',
  -- Writing instructions for replies.
  style TEXT NOT NULL DEFAULT '',
  lookback_days INTEGER NOT NULL DEFAULT 7,
  scan_every_hours INTEGER NOT NULL DEFAULT 6,
  min_score INTEGER NOT NULL DEFAULT 60,
  daily_draft_cap INTEGER NOT NULL DEFAULT 10,
  per_subreddit_daily_cap INTEGER NOT NULL DEFAULT 2,
  active INTEGER NOT NULL DEFAULT 1,
  -- JSON array of phrases Kinetic searches all of Reddit for (planned by the model, refreshed weekly).
  search_queries TEXT NOT NULL DEFAULT '[]',
  -- Searches already run with nothing to show, so a retry asks for different ones.
  tried_queries TEXT NOT NULL DEFAULT '[]',
  discovered_at TEXT,
  -- Scans in a row that ended with nothing to review (reset when something turns up).
  empty_attempts INTEGER NOT NULL DEFAULT 0,
  last_scan_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX reddit_projects_ws ON reddit_projects (workspace_id);

CREATE TABLE reddit_project_subreddits (
  project_id INTEGER NOT NULL REFERENCES reddit_projects(id) ON DELETE CASCADE,
  subreddit TEXT NOT NULL COLLATE NOCASE,
  enabled INTEGER NOT NULL DEFAULT 1,
  -- Notes on the subreddit's rules (what is allowed, links, self-promotion).
  rules TEXT NOT NULL DEFAULT '',
  -- unknown | no_links | links_ok | no_promotion
  promo_policy TEXT NOT NULL DEFAULT 'unknown',
  muted_reason TEXT,
  -- you | suggested (by the model) | found (good posts kept turning up there in searches)
  source TEXT NOT NULL DEFAULT 'you',
  -- Removed by a person: never added back by discovery.
  removed INTEGER NOT NULL DEFAULT 0,
  added_at TEXT,
  last_scanned_at TEXT,
  PRIMARY KEY (project_id, subreddit)
);

-- One Reddit account = one Chrome profile with the Companion paired (a device).
CREATE TABLE reddit_accounts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  username TEXT NOT NULL COLLATE NOCASE,
  device_id INTEGER REFERENCES companion_devices(id) ON DELETE SET NULL,
  daily_cap INTEGER NOT NULL DEFAULT 5,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (workspace_id, username)
);

CREATE TABLE reddit_project_accounts (
  project_id INTEGER NOT NULL REFERENCES reddit_projects(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES reddit_accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, account_id)
);

-- Every post seen in a scan, once per workspace (scans are shared between projects).
CREATE TABLE reddit_posts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL,            -- t3_...
  subreddit TEXT NOT NULL COLLATE NOCASE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  permalink TEXT NOT NULL,
  posted_at TEXT,
  comment_count INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  -- JSON thread snapshot {post, comments[]} once read; NULL until then.
  thread TEXT,
  thread_read_at TEXT,
  first_seen_at TEXT NOT NULL,
  UNIQUE (workspace_id, post_id)
);
CREATE INDEX reddit_posts_sub ON reddit_posts (workspace_id, subreddit, posted_at);

-- A post judged for a project: the review queue.
CREATE TABLE reddit_opportunities (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES reddit_projects(id) ON DELETE CASCADE,
  post_id INTEGER NOT NULL REFERENCES reddit_posts(id) ON DELETE CASCADE,
  -- triage | not_relevant | reading | drafting | new | accepted | posted | rejected | skipped | failed
  status TEXT NOT NULL DEFAULT 'triage',
  score INTEGER,
  intent TEXT,
  reason TEXT,
  reply_to TEXT,                    -- 'post' or a comment thing id (t1_...)
  reply_to_author TEXT,
  reply_to_permalink TEXT,
  draft TEXT,
  angle TEXT,                       -- one line: the point the draft makes (anti-repetition)
  mentions_us INTEGER NOT NULL DEFAULT 0, -- the draft says what we do (for the 9:1 balance)
  account_id INTEGER REFERENCES reddit_accounts(id) ON DELETE SET NULL,
  reject_reason TEXT,
  reject_note TEXT,
  skip_reason TEXT,
  posted_url TEXT,
  fill_task_id INTEGER,
  error TEXT,
  drafted_at TEXT,
  -- A person asked for a draft although the model judged it a poor fit.
  forced INTEGER NOT NULL DEFAULT 0,
  decided_at TEXT,
  posted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, post_id)
);
CREATE INDEX reddit_opps_queue ON reddit_opportunities (project_id, status, score DESC);

CREATE TABLE reddit_scans (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  -- running | done | failed
  status TEXT NOT NULL DEFAULT 'running',
  subreddits TEXT NOT NULL DEFAULT '[]',
  -- Projects this scan covers (only their last_scan_at moves).
  project_ids TEXT NOT NULL DEFAULT '[]',
  -- Set once a scan that found nothing has been retried (or given up on).
  retried INTEGER NOT NULL DEFAULT 0,
  posts_seen INTEGER NOT NULL DEFAULT 0,
  posts_new INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

-- Companion tasks the Reddit section owns (scans, thread reads, Open & fill).
ALTER TABLE companion_tasks ADD COLUMN reddit_scan_id INTEGER REFERENCES reddit_scans(id) ON DELETE CASCADE;
ALTER TABLE companion_tasks ADD COLUMN reddit_opportunity_id INTEGER REFERENCES reddit_opportunities(id) ON DELETE CASCADE;
-- Only this browser may run the task (Open & fill must happen where the right account is logged in).
ALTER TABLE companion_tasks ADD COLUMN pinned_device_id INTEGER REFERENCES companion_devices(id) ON DELETE CASCADE;
-- Who the browser is logged in as, per site: {"reddit":"username"}.
ALTER TABLE companion_devices ADD COLUMN identities TEXT NOT NULL DEFAULT '{}';
-- A site asked the person at this browser to do something (captcha, security check): {"site","message","url","since"}.
ALTER TABLE companion_devices ADD COLUMN attention TEXT;
-- Stable id the extension keeps for itself, so pairing the same browser again reuses its entry.
ALTER TABLE companion_devices ADD COLUMN install_id TEXT;

-- Reddit section settings shared by every project of a workspace.
CREATE TABLE reddit_settings (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  -- OpenRouter model id for judging and drafting; NULL = the workspace's default model.
  model TEXT,
  -- When a scan finds nothing to review, try again (new searches, more subreddits) up to this many times.
  max_attempts INTEGER NOT NULL DEFAULT 3
);

-- What the Reddit section did, for the activity feed.
CREATE TABLE reddit_events (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id INTEGER REFERENCES reddit_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX reddit_events_ws ON reddit_events (workspace_id, id DESC);
