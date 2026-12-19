-- =====================================================================
-- 004 - Item editing with change history, Excel update, audit piece counts, bulk-lot checks
-- Additive only: new columns, a new table, a trigger and feature switches.
-- =====================================================================

-- Every change to an item bumps its version. The Excel "update existing items" upload uses it
-- to hold back rows whose item was changed in the ERP after the file was exported.
ALTER TABLE stock_items ADD COLUMN row_version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE stock_items ADD COLUMN updated_at TIMESTAMPTZ;

-- A bulk lot whose pieces ran out while weight is left (or the other way round) stays open
-- with a note here, so someone checks it instead of the leftover silently disappearing.
ALTER TABLE stock_items ADD COLUMN lot_check TEXT NOT NULL DEFAULT '';

CREATE FUNCTION stock_items_bump_version() RETURNS trigger AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_items_bump_version
  BEFORE UPDATE ON stock_items
  FOR EACH ROW EXECUTE FUNCTION stock_items_bump_version();

-- Who changed which field of an item, from what to what, and when.
CREATE TABLE stock_item_history (
  id            BIGSERIAL PRIMARY KEY,
  stock_item_id BIGINT NOT NULL REFERENCES stock_items(id) ON DELETE RESTRICT,
  item_code     TEXT NOT NULL,
  field         TEXT NOT NULL,
  old_value     TEXT,
  new_value     TEXT,
  source        TEXT NOT NULL DEFAULT 'EDIT' CHECK (source IN ('EDIT', 'EXCEL', 'AUDIT')),
  changed_by    TEXT NOT NULL DEFAULT '',
  changed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_item_history_item ON stock_item_history(stock_item_id, id);

-- Audit: who started / closed a session, and how many pieces of a bulk lot were counted.
ALTER TABLE audit_sessions ADD COLUMN started_by TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_sessions ADD COLUMN completed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_scans ADD COLUMN pieces INTEGER NOT NULL DEFAULT 1;

-- New switchable feature: edit existing items (form and Excel update). On for Owner, off for Staff.
INSERT INTO role_features (role, feature_key, enabled) VALUES
  ('OWNER', 'STOCK_EDIT', true),
  ('STAFF', 'STOCK_EDIT', false)
ON CONFLICT (role, feature_key) DO NOTHING;
