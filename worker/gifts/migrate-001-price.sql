-- Adds the price range to a registry created before prices existed. Run ONCE
-- (a second run fails with "duplicate column", which is harmless):
--   npm run gifts:migrate -- --file worker/gifts/migrate-001-price.sql
-- A database created from the current schema.sql already has these columns.
ALTER TABLE items ADD COLUMN price_min INTEGER;
ALTER TABLE items ADD COLUMN price_max INTEGER;
