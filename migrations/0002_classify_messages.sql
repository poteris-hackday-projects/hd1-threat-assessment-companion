CREATE TABLE IF NOT EXISTS message_classifications (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    claim_token TEXT NOT NULL,
    lease_until INTEGER NOT NULL,
    classified_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS messages_by_recipient_and_severity
ON messages (message_recipient, severity DESC, time_sent, id);
