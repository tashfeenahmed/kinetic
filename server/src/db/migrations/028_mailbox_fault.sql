-- 1 = the send failed because of the mailbox, its mail server or the network, not because of the lead.
-- These failures do not count towards the tries after which a lead is stopped.
ALTER TABLE scheduled_emails ADD COLUMN mailbox_fault INTEGER NOT NULL DEFAULT 0;
UPDATE scheduled_emails SET mailbox_fault = 1
WHERE status = 'failed' AND (error IN ('Connection timeout', 'Greeting never received') OR error LIKE 'connect E%' OR error LIKE 'getaddrinfo %' OR error LIKE 'Invalid login%');
