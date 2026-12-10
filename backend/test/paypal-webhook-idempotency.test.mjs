import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

test('PayPal webhook retries events that were not processed successfully', () => {
  assert.match(source, /SELECT status FROM webhook_events WHERE provider = 'paypal' AND external_event_id = \?/);
  assert.match(source, /existingEvent\.status === 'processed' \|\| existingEvent\.status === 'ignored'/);
  assert.match(source, /UPDATE webhook_events SET status = 'received', error_message = NULL WHERE provider = 'paypal' AND external_event_id = \?/);
});

test('PayPal sale authorization remains gated by server-verified payment and subscription details', () => {
  assert.match(source, /await verifyPayPalWebhook\(request, env, rawBody\)/);
  assert.match(source, /getPayPalSale\(env, saleId\)/);
  assert.match(source, /getPayPalSubscription\(env, subscriptionId\)/);
  assert.match(source, /PAYPAL_PAYMENT_NOT_COMPLETED/);
  assert.match(source, /PAYPAL_PAYMENT_ASSOCIATION_MISMATCH/);
  assert.match(source, /PAYPAL_PAYMENT_AMOUNT_MISMATCH/);
  assert.match(source, /paypal-sale-grant:\$\{saleId\}/);
});

test('failed and cancelled subscription events do not grant credits or upgrade the account', () => {
  const start = source.indexOf('async function markSubscriptionNonActive');
  const end = source.indexOf('async function recordRefundOrReversal', start);
  assert.ok(start >= 0 && end > start);
  const handler = source.slice(start, end);
  assert.match(handler, /UPDATE subscriptions SET status = \?, cancel_at_period_end = 1/);
  assert.doesNotMatch(handler, /credit_balances|credit_transactions|subscription_grant|UPDATE users SET plan/);
});

test('PayPal checkout maps each supported plan to its configured price and authenticated user', () => {
  assert.match(source, /const PLANS: Record<Exclude<Plan, 'free'>, \{ priceCents: number; credits: number; envPlanKey: keyof Env \}>/);
  assert.match(source, /starter: \{ priceCents: 999, credits: 200, envPlanKey: 'PAYPAL_PLAN_STARTER_MONTHLY' \}/);
  assert.match(source, /creator: \{ priceCents: 2499, credits: 1000, envPlanKey: 'PAYPAL_PLAN_CREATOR_MONTHLY' \}/);
  assert.match(source, /pro: \{ priceCents: 4999, credits: 2000, envPlanKey: 'PAYPAL_PLAN_PRO_MONTHLY' \}/);
  assert.match(source, /const \{ user \} = await requireAuth\(request, env\);[\s\S]*?const planId = getPayPalPlanId\(env, plan\);[\s\S]*?createPayPalSubscription\(env, plan, planId, user\)/);
  assert.match(source, /INSERT INTO subscriptions \(id, user_id, paypal_subscription_id, paypal_plan_id, plan, status\)[\s\S]*?bind\(subId, user\.id, paypal\.id, planId, plan, 'pending'\)/);
  assert.match(source, /custom_id: user\.id/);
});

test('PayPal webhook verifies the raw notification before recording or processing it', () => {
  assert.match(source, /const rawBody = await request\.text\(\);[\s\S]*?const verified = await verifyPayPalWebhook\(request, env, rawBody\);[\s\S]*?if \(!verified\) throw new HttpError\(400, 'PAYPAL_WEBHOOK_SIGNATURE_INVALID'/);
  assert.match(source, /verification_status === 'SUCCESS'/);
  assert.match(source, /webhook_id: env\.PAYPAL_WEBHOOK_ID/);
  assert.match(source, /transmission_sig: request\.headers\.get\('paypal-transmission-sig'\)/);
});

test('only verified completed sales matching the stored user, plan, and amount reach the idempotent grant', () => {
  const start = source.indexOf('async function recordPaymentAndGrantCredits');
  const end = source.indexOf('async function markSubscriptionNonActive', start);
  assert.ok(start >= 0 && end > start);
  const handler = source.slice(start, end);
  assert.match(handler, /sale\.state !== 'completed' && sale\.status !== 'COMPLETED'[\s\S]*?PAYPAL_PAYMENT_NOT_COMPLETED/);
  assert.match(handler, /details\.custom_id !== sub\.user_id[\s\S]*?PAYPAL_PAYMENT_ASSOCIATION_MISMATCH/);
  assert.match(handler, /configuredAmount \* 100 !== PLANS\[sub\.plan\]\.priceCents[\s\S]*?PAYPAL_PAYMENT_AMOUNT_MISMATCH/);
  assert.match(handler, /INSERT OR IGNORE INTO credit_transactions[\s\S]*?paypal-sale-grant:\$\{saleId\}/);
  assert.match(handler, /UPDATE credit_balances SET balance = balance \+ \?, monthly_allowance = monthly_allowance \+ \?[\s\S]*?WHERE user_id = \? AND changes\(\) > 0/);
  assert.match(handler, /UPDATE users SET plan = \?[^\n]*EXISTS \(SELECT 1 FROM credit_transactions WHERE idempotency_key = \?\)/);
});
