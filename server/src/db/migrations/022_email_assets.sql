-- Files uploaded for emails: images placed in a body (served publicly at /img/<token>.<ext>
-- so recipients' mail clients can load them) and attachments on sequence steps (private).
CREATE TABLE email_assets (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','attachment')),
  token TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX email_assets_workspace ON email_assets (workspace_id, kind);

-- Files attached to a step variant: JSON [{id, filename, size, content_type}] (ids of email_assets).
ALTER TABLE sequence_steps ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
