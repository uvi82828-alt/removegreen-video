-- Independent feedback storage. Additive migration; does not alter processing, billing, or auth tables.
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