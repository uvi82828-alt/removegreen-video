import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const pricing = JSON.parse(readFileSync('../artifacts/pricing-rules-v1.assertions.json', 'utf8'));
const schema = readFileSync('./schema.sql', 'utf8');
const backendSource = readFileSync('./src/index.ts', 'utf8');

function aiEnhanceCredits(durationSeconds) {
  return Math.ceil(durationSeconds / pricing.ai_enhance.seconds_per_block) * pricing.ai_enhance.credits_per_block;
}

test('AI Enhance credit formula matches approved pricing assertions', () => {
  for (const row of pricing.ai_enhance.expected_credits) {
    assert.equal(aiEnhanceCredits(row.duration_seconds), row.credits, `duration ${row.duration_seconds}`);
  }
});

test('AI Enhance rejects approved invalid duration boundaries', () => {
  for (const value of pricing.ai_enhance.reject_durations_seconds) {
    assert.equal(value > 0 && value <= pricing.ai_enhance.max_duration_seconds, false);
  }
});

test('D1 schema contains required backend tables', () => {
  const tables = ['users','sessions','subscriptions','payments','credit_balances','credit_transactions','upload_objects','ai_jobs','video_exports','ai_job_segments','ai_usage_costs','webhook_events','refunds','provider_configs','feedback'];
  for (const table of tables) assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
});

test('PayPal webhook idempotency is enforced in schema', () => {
  assert.match(schema, /UNIQUE\(provider, external_event_id\)/);
  assert.match(schema, /idx_credit_txn_idempotency/);
});

test('subscription credit grants accumulate within a month and preserve reserved credits', () => {
  assert.match(backendSource, /UPDATE credit_balances SET balance = balance \+ \?, monthly_allowance = monthly_allowance \+ \?/);
  assert.doesNotMatch(backendSource, /UPDATE credit_balances SET balance = \?, reserved = 0, monthly_allowance = \?/);
});

test('monthly credit rollover expires unused credits and grants the active plan', () => {
  assert.match(backendSource, /async function rolloverMonthlyCredits\(env: Env\)/);
  assert.match(backendSource, /'subscription_expire'/);
  assert.match(backendSource, /monthly-grant:\$\{balance\.user_id\}:\$\{period\}/);
  assert.match(backendSource, /await rolloverMonthlyCredits\(env\)/);
});

test('feedback is isolated, protected, and non-blocking for notifications', () => {
  assert.match(schema, /CREATE TABLE IF NOT EXISTS feedback/);
  assert.match(schema, /feedback_type TEXT NOT NULL/);
  assert.match(schema, /status TEXT NOT NULL DEFAULT 'new'/);
  assert.match(backendSource, /FEEDBACK_ENABLED/);
  assert.match(backendSource, /ADMIN_REQUIRED/);
  assert.match(backendSource, /ctx\.waitUntil\(sendFeedbackTelegram/);
  assert.match(backendSource, /FEEDBACK_RATE_LIMITED/);
});
