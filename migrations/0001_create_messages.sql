CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY NOT NULL,
    message_recipient TEXT NOT NULL,
    time_collected TEXT NOT NULL,
    time_sent TEXT NOT NULL,
    source_type TEXT,
    source_url TEXT,
    source_message_id TEXT,
    message_text TEXT,
    severity INTEGER NOT NULL CHECK (severity BETWEEN 0 AND 5),
    tags TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX IF NOT EXISTS messages_by_recipient_and_time ON messages (message_recipient, time_sent, id);
