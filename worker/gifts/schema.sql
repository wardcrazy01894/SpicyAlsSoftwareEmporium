-- The gift registry's one table (D1 / SQLite). Safe to re-run:
--   npm run gifts:schema
-- A bought item keeps its row; bought_at is what hides it from the public list.
-- claimed_at is a visitor's "I bought this": the item stays on the list, and the
-- page marks it as taken, for three weeks. claim_key is the hash of the key that undoes it.
-- Only the owner sets bought_at.
-- links is a JSON list of { label, url }, written only by the worker.
-- The price is a range in whole dollars: both NULL for "no price", both equal
-- for a single price. A change to this table also needs a migrate-NNN-*.sql
-- for the database that already exists (a test checks the two agree).
CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  details    TEXT NOT NULL DEFAULT '',
  links      TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  bought_at  TEXT,
  price_min  INTEGER,
  price_max  INTEGER,
  claimed_at TEXT,
  claim_key  TEXT
);
