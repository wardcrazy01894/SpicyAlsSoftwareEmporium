-- Adds a visitor's "I bought this" flag to each item. Run ONCE, before deploying
-- the worker that expects it (the worker before it simply ignores the columns):
--   npm run gifts:migrate -- --file worker/gifts/migrate-003-claims.sql
ALTER TABLE items ADD COLUMN claimed_at TEXT;
ALTER TABLE items ADD COLUMN claim_key TEXT;
