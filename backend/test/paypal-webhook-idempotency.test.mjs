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

test('failed and cancelled subscription events do not grant credits', () => {
  const start = source.indexOf('async function markSubscriptionNonActive');
  const end = source.indexOf('async function recordRefundOrReversal', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(source.slice(start, end), /credit_balances|credit_transactions|subscription_grant/);
});
