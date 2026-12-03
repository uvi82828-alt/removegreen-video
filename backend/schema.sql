-- RemoveGreen.video backend schema v1
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_user_id TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  avatar_url TEXT,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','starter','creator','pro')),
  paypal_payer_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_google_user_id ON users(google_user_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paypal_subscription_id TEXT UNIQUE,
  paypal_plan_id TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('starter','creator','pro')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended','cancelled','expired','failed')),
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_paypal ON subscriptions(paypal_subscription_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
  paypal_event_id TEXT,
  paypal_sale_id TEXT,
  paypal_subscription_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL CHECK (status IN ('pending','completed','refunded','reversed','failed')),
  plan TEXT NOT NULL CHECK (plan IN ('starter','creator','pro')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  raw_resource_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paypal_event ON payments(paypal_event_id) WHERE paypal_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);

CREATE TABLE IF NOT EXISTS credit_balances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  monthly_allowance INTEGER NOT NULL DEFAULT 0 CHECK (monthly_allowance >= 0),
  credit_period TEXT,
  reset_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (reserved <= balance)
);

CREATE TABLE IF NOT EXISTS credit_transactions (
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_txn_idempotency ON credit_transactions(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_credit_txn_user ON credit_transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credit_txn_job ON credit_transactions(job_id);

CREATE TABLE IF NOT EXISTS upload_objects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('ai_input','background_image','background_video','ai_output','intermediate')),
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 524288000),
  status TEXT NOT NULL DEFAULT 'authorized' CHECK (status IN ('authorized','uploaded','attached','deleted','expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_upload_objects_user ON upload_objects(user_id);
CREATE INDEX IF NOT EXISTS idx_upload_objects_expires ON upload_objects(expires_at, status);

CREATE TABLE IF NOT EXISTS ai_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL CHECK (feature IN ('ai_enhance','ai_image_background','ai_video_background')),
  model_provider TEXT NOT NULL DEFAULT 'fal.ai',
  model_name TEXT NOT NULL,
  duration_seconds REAL NOT NULL CHECK (duration_seconds > 0),
  fps INTEGER,
  resolution TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','processing','finalizing','completed','failed')),
  credits_reserved INTEGER NOT NULL DEFAULT 0,
  credits_consumed INTEGER NOT NULL DEFAULT 0,
  provider_cost_cents INTEGER,
  provider_job_id TEXT,
  input_key TEXT NOT NULL,
  output_key TEXT,
  idempotency_key TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_jobs_user_idempotency ON ai_jobs(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_user_created ON ai_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_status ON ai_jobs(status);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_expires ON ai_jobs(expires_at);

CREATE TABLE IF NOT EXISTS video_exports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input_key TEXT NOT NULL,
  background_key TEXT,
  background_mode TEXT NOT NULL CHECK (background_mode IN ('solid','image','video')),
  background_color TEXT,
  background_fit TEXT NOT NULL DEFAULT 'cover' CHECK (background_fit IN ('cover','contain')),
  resolution TEXT NOT NULL DEFAULT '720p' CHECK (resolution IN ('720p','1080p')),
  credits_reserved INTEGER NOT NULL DEFAULT 0 CHECK (credits_reserved >= 0),
  credits_consumed INTEGER NOT NULL DEFAULT 0 CHECK (credits_consumed >= 0),
  target_json TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  duration_seconds REAL NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 30),
  status TEXT NOT NULL CHECK (status IN ('queued','processing','completed','failed')),
  output_key TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_exports_user_idempotency ON video_exports(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_video_exports_status ON video_exports(status);
CREATE INDEX IF NOT EXISTS idx_video_exports_expires ON video_exports(expires_at);

CREATE TABLE IF NOT EXISTS ai_job_segments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
  segment_index INTEGER NOT NULL,
  provider_job_id TEXT,
  model_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','processing','completed','failed')),
  input_key TEXT,
  output_key TEXT,
  provider_cost_cents INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  UNIQUE(job_id, segment_index)
);

CREATE TABLE IF NOT EXISTS ai_usage_costs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity REAL NOT NULL,
  cost_cents INTEGER NOT NULL,
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('received','processed','ignored','failed')),
  error_message TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider, external_event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_provider_type ON webhook_events(provider, event_type);

CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','processed')),
  used_ratio REAL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TEXT
);

CREATE TABLE IF NOT EXISTS provider_configs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  feature TEXT NOT NULL,
  model_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  price_unit TEXT NOT NULL,
  price_cents_per_unit REAL NOT NULL,
  credit_formula_json TEXT NOT NULL,
  max_duration_seconds INTEGER,
  timeout_seconds INTEGER NOT NULL DEFAULT 1800,
  retry_limit INTEGER NOT NULL DEFAULT 2,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider, feature, model_name)
);

INSERT OR IGNORE INTO provider_configs (
  id, provider, feature, model_name, enabled, price_unit, price_cents_per_unit,
  credit_formula_json, max_duration_seconds, timeout_seconds, retry_limit
) VALUES (
  'fal_ai_veed_green_screen_v1',
  'fal.ai',
  'ai_enhance',
  'fal-ai/veed/video-background-removal/green-screen',
  1,
  'second_at_30fps',
  2.5,
  '{"seconds_per_block":5,"credits_per_block":13,"formula":"ceil(duration_seconds/5)*13"}',
  60,
  1800,
  2
);

CREATE TABLE IF NOT EXISTS transparent_exports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input_key TEXT NOT NULL,
  target_json TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  duration_seconds REAL NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 30),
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
  encoder_route TEXT CHECK (encoder_route IN ('vps','modal'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transparent_exports_user_idempotency ON transparent_exports(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_status ON transparent_exports(status);
CREATE INDEX IF NOT EXISTS idx_transparent_exports_expires ON transparent_exports(expires_at);

-- Independent feedback storage. Keep this table isolated from processing, billing, and auth data.
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  feedback_type TEXT NOT NULL CHECK (feedback_type IN ('bug','feature','quality','other')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  rating TEXT CHECK (rating IS NULL OR rating IN ('good','needs_improvement')),
  issue_category TEXT,
  tool_name TEXT,
  job_id TEXT,
  page_url TEXT,
  user_id TEXT,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewing','planned','resolved')),
  fingerprint_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_type ON feedback(feedback_type);
CREATE INDEX IF NOT EXISTS idx_feedback_tool ON feedback(tool_name);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
CREATE INDEX IF NOT EXISTS idx_feedback_issue_category ON feedback(issue_category);
CREATE INDEX IF NOT EXISTS idx_feedback_fingerprint_created ON feedback(fingerprint_hash, created_at DESC);
