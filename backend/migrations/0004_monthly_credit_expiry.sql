-- Track the calendar month for subscription Credits.
-- Monthly Credits expire at the next rollover; reserved Credits remain protected.
ALTER TABLE credit_balances ADD COLUMN credit_period TEXT;

-- Existing balances belong to the month in which this migration is deployed.
UPDATE credit_balances
SET credit_period = strftime('%Y-%m', 'now')
WHERE credit_period IS NULL;
