-- Add authoritative MP4 resolution and auditable MP4 Credit transaction types.
PRAGMA foreign_keys = OFF;

ALTER TABLE video_exports ADD COLUMN resolution TEXT NOT NULL DEFAULT '720p' CHECK (resolution IN ('720p','1080p'));

CREATE TABLE credit_transactions_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id TEXT,
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('subscription_grant','ai_reserve','ai_consume','ai_release','mp4_reserve','mp4_consume','mp4_release','webm_reserve','webm_consume','webm_release','refund','admin_adjustment','subscription_expire')),
  feature TEXT,
  idempotency_key TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO credit_transactions_v2 (id,user_id,job_id,subscription_id,amount,type,feature,idempotency_key,description,created_at)
  SELECT id,user_id,job_id,subscription_id,amount,type,feature,idempotency_key,description,created_at FROM credit_transactions;
DROP TABLE credit_transactions;
ALTER TABLE credit_transactions_v2 RENAME TO credit_transactions;
CREATE UNIQUE INDEX idx_credit_txn_idempotency ON credit_transactions(idempotency_key);
CREATE INDEX idx_credit_txn_user ON credit_transactions(user_id, created_at DESC);
CREATE INDEX idx_credit_txn_job ON credit_transactions(job_id);

PRAGMA foreign_keys = ON;
