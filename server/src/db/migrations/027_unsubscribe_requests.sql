-- Unsubscribe mails that mail apps sent for the List-Unsubscribe header were stored as ordinary or
-- automatic replies and the address was never blocked. Honour the ones already received.
INSERT OR IGNORE INTO blacklisted_emails (workspace_id, email, reason, source, created_at)
SELECT r.workspace_id, lower(trim(COALESCE(s.to_email, r.from_email))), 'unsubscribed', 'reply', strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM replies r LEFT JOIN sent_emails s ON s.id = r.sent_email_id
WHERE r.folder != 'bounced' AND lower(trim(r.subject)) IN ('unsubscribe', 'unsubscribe me', 'unsubscribe request');
