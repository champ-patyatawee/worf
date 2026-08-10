CREATE TABLE IF NOT EXISTS message_images (
    id TEXT PRIMARY KEY NOT NULL,
    message_id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_message_images_message ON message_images(message_id);
