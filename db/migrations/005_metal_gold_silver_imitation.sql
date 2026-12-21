-- =====================================================================
-- 005 - Metal type is Gold / Silver / Imitation (client meeting, Dec 2026).
--   * The gold karat (916 / 18K / 24K) lives in purity; the bill rate is chosen from it.
--   * Categories: metal becomes Gold / Silver, and a new default_purity keeps the karat
--     of the old gold categories, so a new item in "RING 916" still gets purity 916.
--   * Bill lines get a purity column, so a sale of plain "Gold" still records its karat.
--   * Stock items are NOT rewritten here. Items come in through the import / stock form,
--     which turn old names ("Gold 916") into Gold + purity 916, and the app still reads
--     old-style names correctly (rate, filters, night closing use LIKE 'Gold%').
--   * No CHECK on metal_type: the app accepts only the three values (server/metal.js).
-- =====================================================================

-- ---------- Categories ----------
ALTER TABLE stock_categories ADD COLUMN default_purity TEXT NOT NULL DEFAULT '';

UPDATE stock_categories
   SET default_purity = CASE
         WHEN metal_type ~* '24\s*k' THEN '24K'
         WHEN metal_type ~* '18\s*k' THEN '18K'
         WHEN metal_type ~* '916|22\s*k' THEN '916'
         ELSE '' END,
       metal_type = 'Gold'
 WHERE metal_type ~* '^gold' AND metal_type <> 'Gold';

UPDATE stock_categories SET metal_type = 'Silver' WHERE metal_type ~* '^silver' AND metal_type <> 'Silver';

ALTER TABLE stock_categories ALTER COLUMN metal_type SET DEFAULT 'Gold';

-- ---------- Stock items ----------
ALTER TABLE stock_items ALTER COLUMN metal_type SET DEFAULT 'Gold';
CREATE INDEX idx_stock_metal ON stock_items(metal_type);

-- ---------- Bill lines keep the karat ----------
ALTER TABLE bill_items ADD COLUMN purity TEXT NOT NULL DEFAULT '';
