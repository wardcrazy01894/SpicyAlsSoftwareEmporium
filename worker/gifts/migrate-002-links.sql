-- Replaces an item's single link with a list of named links. Run ONCE, after
-- migrate-001 and straight before deploying the worker that expects it (the
-- worker before it writes the `url` column this removes):
--   npm run gifts:migrate -- --file worker/gifts/migrate-002-links.sql
-- An existing link is kept, as the item's one unnamed link.
ALTER TABLE items ADD COLUMN links TEXT NOT NULL DEFAULT '[]';
UPDATE items SET links = json_array(json_object('label', '', 'url', url)) WHERE url != '';
ALTER TABLE items DROP COLUMN url;
