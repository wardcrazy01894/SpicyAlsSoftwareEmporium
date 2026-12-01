-- Starter items for a brand-new registry, so there is something to edit:
--   npm run gifts:seed
-- Does nothing once the table has any row (bought ones included), so it can
-- never duplicate or resurrect items. After this, the list is managed from the
-- page itself (Owner sign-in), not from this file.
INSERT INTO items (title, details, url, created_at)
SELECT title, details, '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT 'Tennis Balls' AS title, 'Wilson US Open Extra Duty' AS details
  UNION ALL
  SELECT 'Sneakers', 'Size 8. Black, minimal logos, white bottoms, and I can run in them.'
)
WHERE NOT EXISTS (SELECT 1 FROM items);
