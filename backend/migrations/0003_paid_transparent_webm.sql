-- Upgrade an existing transparent_exports table from the free 30-second
-- constraint to the paid cloud 60-second profile while preserving rows.
PRAGMA foreign_keys=OFF;
CREATE TABLE transparent_exports_v3 (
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
  completed_at TEXT,
  resolution TEXT NOT NULL DEFAULT '720p',
  credits_reserved INTEGER NOT NULL DEFAULT 0,
  credits_consumed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO transparent_exports_v3
  (id,user_id,input_key,target_json,settings_json,duration_seconds,status,output_key,output_bytes,attempts,idempotency_key,error_code,error_message,expires_at,created_at,started_at,completed_at,resolution,credits_reserved,credits_consumed)
SELECT id,user_id,input_key,target_json,settings_json,duration_seconds,status,output_key,output_bytes,attempts,idempotency_key,error_code,error_message,expires_at,created_at,started_at,completed_at,'720p',0,0
FROM transparent_exports;
DROP TABLE transparent_exports;
ALTER TABLE transparent_exports_v3 RENAME TO transparent_exports;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transparent_exports_user_idempotency ON transparent_exports(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_status ON transparent_exports(status);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_expires ON transparent_exports(expires_at);
PRAGMA foreign_keys=ON;
