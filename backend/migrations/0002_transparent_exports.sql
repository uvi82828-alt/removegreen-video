CREATE TABLE IF NOT EXISTS transparent_exports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input_key TEXT NOT NULL,
  target_json TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  duration_seconds REAL NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 60),
  status TEXT NOT NULL CHECK (status IN ('queued','processing','completed','failed')),
  output_key TEXT NOT NULL,
  output_bytes INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transparent_exports_user_idempotency ON transparent_exports(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_status ON transparent_exports(status);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_expires ON transparent_exports(expires_at);
