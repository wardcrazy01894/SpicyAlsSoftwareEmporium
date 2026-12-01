-- The gift registry's one table (D1 / SQLite). Safe to re-run:
--   npm run gifts:schema
-- A bought item keeps its row; bought_at is what hides it from the public list.
CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  details    TEXT NOT NULL DEFAULT '',
  url        TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  bought_at  TEXT
);
