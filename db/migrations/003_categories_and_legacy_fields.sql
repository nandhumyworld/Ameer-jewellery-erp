-- =====================================================================
-- 003 - Category master with per-category tag series, and the fields
--       needed to carry the legacy stock over as-is.
--
--   * stock_categories: each category owns a tag prefix, a number range
--     (series) and a counter. Silver and gold can share a letter because
--     their ranges differ (C001.. silver CHAIN, C9001.. gold CHAIN 916).
--   * The "same tag" guard now also covers tags written without a hyphen:
--     P50 = P050 = P-050. A tag number can exist only once, forever.
--   * New stock columns: purity (as written in the old app), fixed_price,
--     legacy_barcode (kept, not shown), legacy_id.
--   * Data-quality rules (allowed purities, price checks...) are NOT added
--     here on purpose: legacy data is loaded as-is and cleaned in the app
--     first. Add them in a later migration.
-- =====================================================================

-- ---------- Category master ----------
CREATE TABLE stock_categories (
  id                 BIGSERIAL PRIMARY KEY,
  name               TEXT NOT NULL,
  metal_type         TEXT NOT NULL DEFAULT 'Gold 916',   -- default metal for new items
  prefix             TEXT NOT NULL,
  code_style         TEXT NOT NULL DEFAULT 'PLAIN' CHECK (code_style IN ('PLAIN', 'HYPHEN')), -- P050 or RG-050
  min_digits         INTEGER NOT NULL DEFAULT 3 CHECK (min_digits BETWEEN 1 AND 8),
  series_start       BIGINT NOT NULL DEFAULT 1 CHECK (series_start >= 1),
  series_end         BIGINT CHECK (series_end IS NULL OR series_end >= series_start),
  last_number        BIGINT NOT NULL DEFAULT 0,          -- only ever goes up
  default_va_percent NUMERIC(7,3) NOT NULL DEFAULT 0,
  is_active          BOOLEAN NOT NULL DEFAULT true,
  sort_order         INTEGER NOT NULL DEFAULT 100,
  created_by         TEXT NOT NULL DEFAULT '',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT stock_categories_name_unique UNIQUE (name),
  CONSTRAINT stock_categories_name_format CHECK (name = btrim(name) AND name <> ''),
  CONSTRAINT stock_categories_prefix_format CHECK (prefix ~ '^[0-9]*[A-Z]+$')
);
-- No two ACTIVE categories may differ only by letter case.
CREATE UNIQUE INDEX ux_stock_categories_active_name ON stock_categories (upper(name)) WHERE is_active;

-- Counter never goes down.
CREATE FUNCTION stock_categories_counter_up_only() RETURNS trigger AS $$
BEGIN
  IF NEW.last_number < OLD.last_number THEN
    RAISE EXCEPTION 'Tag counter for category % cannot go back (% -> %)', OLD.name, OLD.last_number, NEW.last_number
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.prefix IS DISTINCT FROM OLD.prefix OR NEW.series_start IS DISTINCT FROM OLD.series_start
     OR NEW.code_style IS DISTINCT FROM OLD.code_style THEN
    RAISE EXCEPTION 'Prefix, series start and code style of category % cannot be changed', OLD.name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_categories_counter_up_only
  BEFORE UPDATE ON stock_categories
  FOR EACH ROW EXECUTE FUNCTION stock_categories_counter_up_only();

-- The app's original categories (RG-001 style). Kept so existing items and
-- numbering keep working, but hidden from the dropdowns.
INSERT INTO stock_categories (name, metal_type, prefix, code_style, min_digits, is_active, sort_order, last_number)
SELECT v.name, v.metal, v.prefix, 'HYPHEN', 3, false, 900,
       COALESCE((SELECT last_number FROM item_code_counters c WHERE c.prefix = v.prefix), 0)
FROM (VALUES
  ('Ring', 'Gold 916', 'RG'), ('Chain', 'Gold 916', 'CH'), ('Earring', 'Gold 916', 'ER'),
  ('Bangle', 'Gold 916', 'BG'), ('Necklace', 'Gold 916', 'NK'), ('Haram', 'Gold 916', 'HR'),
  ('Pendant', 'Gold 916', 'PD'), ('Bracelet', 'Gold 916', 'BR'), ('Mangalsutra', 'Gold 916', 'MS'),
  ('Anklet', 'Silver', 'AN'), ('Gold Coin', 'Gold 24K', 'CN'), ('Silver Coin', 'Silver', 'SC'),
  ('Pooja Silver', 'Silver', 'PS'), ('Silver', 'Silver', 'SL'), ('Other', 'Gold 916', 'IT')
) AS v(name, metal, prefix);

-- The shop's categories, from the legacy stock export (19 Dec 2026).
-- last_number = highest tag ever used in the old app, INCLUDING the rows held
-- back for a later load (92.50 RING, DOLLAR, STUD, GIFTED ITEM, JIMMIKY), so
-- new tags never land on them.
-- Silver series: 1..8999, at least 3 digits (P050, P1172).
INSERT INTO stock_categories (name, metal_type, prefix, code_style, min_digits, series_start, series_end, last_number, sort_order) VALUES
  ('PAYALS',       'Silver', 'P',   'PLAIN', 3, 1, 8999, 1172, 10),
  ('CHAIN',        'Silver', 'C',   'PLAIN', 3, 1, 8999,  444, 11),
  ('KADA',         'Silver', 'K',   'PLAIN', 3, 1, 8999,  362, 12),
  ('BRACELET',     'Silver', 'B',   'PLAIN', 3, 1, 8999,  329, 13),
  ('BANGAL',       'Silver', 'BA',  'PLAIN', 3, 1, 8999,  233, 14),
  ('THAGUDU ITEM', 'Silver', 'TI',  'PLAIN', 3, 1, 8999,  141, 15),
  ('THANDI',       'Silver', 'T',   'PLAIN', 3, 1, 8999,  101, 16),
  ('IDUPPU KODI',  'Silver', 'IK',  'PLAIN', 3, 1, 8999,   92, 17),
  ('METTI',        'Silver', 'M',   'PLAIN', 3, 1, 8999,   98, 18),
  ('SUL KAPPU',    'Silver', 'SK',  'PLAIN', 3, 1, 8999,   12, 19),
  ('KEY CHAIN',    'Silver', 'KC',  'PLAIN', 3, 1, 8999,    9, 20),
  ('BABY SET',     'Silver', 'BS',  'PLAIN', 3, 1, 8999,    5, 21),
  ('92.50 RING',   'Silver', '95R', 'PLAIN', 3, 1, 8999,  385, 22),
  ('DOLLAR',       'Silver', 'D',   'PLAIN', 3, 1, 8999,  107, 23),
  ('STUD',         'Silver', 'S',   'PLAIN', 3, 1, 8999,   26, 24),
  ('JIMMIKY',      'Silver', 'J',   'PLAIN', 3, 1, 8999,    3, 25),
  ('GIFTED ITEM',  'Silver', 'GI',  'PLAIN', 3, 1, 8999,   18, 26);

-- Gold 916 series: 9001 upwards.
INSERT INTO stock_categories (name, metal_type, prefix, code_style, min_digits, series_start, series_end, last_number, sort_order) VALUES
  ('RING 916',       'Gold 916', 'R',  'PLAIN', 4, 9001, NULL, 9080, 1),
  ('EARRING 916',    'Gold 916', 'E',  'PLAIN', 4, 9001, NULL, 9068, 2),
  ('THALI ITEM 916', 'Gold 916', 'TI', 'PLAIN', 4, 9001, NULL, 9020, 3),
  ('DOLLAR 916',     'Gold 916', 'D',  'PLAIN', 4, 9001, NULL, 9013, 4),
  ('CHAIN 916',      'Gold 916', 'C',  'PLAIN', 4, 9001, NULL, 9011, 5),
  ('MATTAL 916',     'Gold 916', 'M',  'PLAIN', 4, 9001, NULL, 9004, 6),
  ('THAYATH 916',    'Gold 916', 'T',  'PLAIN', 4, 9001, NULL, 9003, 7);

-- ---------- New stock columns ----------
ALTER TABLE stock_items
  ADD COLUMN purity         TEXT NOT NULL DEFAULT '',   -- as written (916, 925, 92.5, 75 ...)
  ADD COLUMN fixed_price    NUMERIC(14,2),              -- when set, billing uses this, not weight x rate
  ADD COLUMN legacy_barcode TEXT,                       -- old app barcode; stored, not shown
  ADD COLUMN legacy_id      TEXT;                       -- old app product id, for tracing

CREATE UNIQUE INDEX ux_stock_items_legacy_barcode ON stock_items (legacy_barcode) WHERE legacy_barcode IS NOT NULL;

-- ---------- Same tag in any spelling = same tag ----------
-- Before: only RG-5 / RG-005. Now also P50 / P050 / P-050 and 95R1 / 95R001.
DROP INDEX ux_stock_items_tag_number;
CREATE UNIQUE INDEX ux_stock_items_tag_number
  ON stock_items ((substring(item_code from '^([0-9]*[A-Z]+)-{0,1}[0-9]{1,15}$')),
                  ((substring(item_code from '^[0-9]*[A-Z]+-{0,1}([0-9]{1,15})$'))::BIGINT))
  WHERE item_code ~ '^[0-9]*[A-Z]+-{0,1}[0-9]{1,15}$';

-- ---------- Every inserted tag raises its category counter ----------
-- (and, for RG-001 style tags, the old prefix counter as before)
CREATE OR REPLACE FUNCTION stock_items_bump_counter() RETURNS trigger AS $$
DECLARE
  m TEXT[];
  n BIGINT;
BEGIN
  m := regexp_match(NEW.item_code, '^([0-9]*[A-Z]+)-?([0-9]{1,15})$');
  IF m IS NOT NULL THEN
    n := m[2]::BIGINT;
    UPDATE stock_categories
       SET last_number = GREATEST(last_number, n), updated_at = now()
     WHERE prefix = m[1]
       AND n >= series_start
       AND (series_end IS NULL OR n <= series_end)
       AND last_number < n;
  END IF;

  m := regexp_match(NEW.item_code, '^([A-Z0-9]+)-([0-9]{1,15})$');
  IF m IS NOT NULL THEN
    INSERT INTO item_code_counters (prefix, last_number)
    VALUES (m[1], m[2]::BIGINT)
    ON CONFLICT (prefix) DO UPDATE
      SET last_number = GREATEST(item_code_counters.last_number, EXCLUDED.last_number),
          updated_at  = now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
