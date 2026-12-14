-- Reddit projects can scan on their own (first scan included) or only when someone clicks "Scan now".
ALTER TABLE reddit_projects ADD COLUMN auto_scan INTEGER NOT NULL DEFAULT 1;

-- Mail from people that is not a reply to anything we sent and not from a lead is labelled
-- "unrelated" (shown as Other): not sorted by the AI, not counted, never changes a lead.
UPDATE replies SET label = 'unrelated', category = 'other', label_source = 'rules', interested = 0,
  ai_status = CASE WHEN ai_status = 'pending' THEN NULL ELSE ai_status END
WHERE campaign_id IS NULL AND sent_email_id IS NULL AND lead_id IS NULL
  AND folder = 'inbox' AND automated = 0 AND label_source != 'manual'
  AND COALESCE(label, category) NOT IN ('bounce', 'other', 'auto_reply', 'out_of_office', 'unrelated');
