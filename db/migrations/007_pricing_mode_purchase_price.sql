-- =====================================================================
-- 007 - Pricing mode and purchase price (client meeting, Dec 2026).
--   * pricing_mode: WEIGHT    - billed as weight x rate (gold / silver)
--                   FIXED     - billed at fixed_price (MRP; 92.50 rings, imitation)
--                   GRAM_RATE - imitation priced by weight: fixed_price = weight x sale_rate_per_gram,
--                               worked out when the item is added. Billing still uses fixed_price.
--   * The mode follows fixed_price automatically (trigger), so Excel import, edit and the
--     stock form can never leave it out of step: no fixed price -> WEIGHT; a fixed price on a
--     WEIGHT item -> FIXED. GRAM_RATE is only set by the app and kept while a price exists.
--   * purchase_price: optional cost of the piece (owner reference, never on the bill).
-- =====================================================================

ALTER TABLE stock_items
  ADD COLUMN pricing_mode       TEXT NOT NULL DEFAULT 'WEIGHT'
    CONSTRAINT stock_items_pricing_mode_check CHECK (pricing_mode IN ('WEIGHT', 'FIXED', 'GRAM_RATE')),
  ADD COLUMN purchase_price     NUMERIC(14,2),
  ADD COLUMN sale_rate_per_gram NUMERIC(12,2);

CREATE FUNCTION stock_items_pricing_mode() RETURNS trigger AS $$
BEGIN
  IF NEW.fixed_price IS NULL THEN
    NEW.pricing_mode := 'WEIGHT';
  ELSIF NEW.pricing_mode = 'WEIGHT' THEN
    NEW.pricing_mode := 'FIXED';
  END IF;
  IF NEW.pricing_mode <> 'GRAM_RATE' THEN
    NEW.sale_rate_per_gram := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_items_pricing_mode
  BEFORE INSERT OR UPDATE OF fixed_price, pricing_mode, sale_rate_per_gram ON stock_items
  FOR EACH ROW EXECUTE FUNCTION stock_items_pricing_mode();

-- Existing rows: a fixed price means FIXED.
UPDATE stock_items SET pricing_mode = 'FIXED' WHERE fixed_price IS NOT NULL;
