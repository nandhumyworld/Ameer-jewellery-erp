-- =====================================================================
-- 008 - Tag print log (client meeting, Dec 2026: "very critical to note when the tag was printed").
-- One row each time tags are SENT to the printer from the app (the browser can't confirm the
-- label actually came out, and a cancelled print dialog looks the same).
-- Kept in its own table, NOT as columns on stock_items: any change to an item bumps its
-- row_version, and the Excel "update existing items" upload would then hold the row back
-- as "changed since export" just because a tag was printed.
-- template_name is filled once tag templates exist (step 7).
-- =====================================================================
CREATE TABLE tag_print_log (
  id            BIGSERIAL PRIMARY KEY,
  stock_item_id BIGINT NOT NULL REFERENCES stock_items(id) ON DELETE RESTRICT,
  item_code     TEXT NOT NULL,
  copies        INTEGER NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 500),
  template_name TEXT NOT NULL DEFAULT '',
  printed_by    TEXT NOT NULL DEFAULT '',
  printed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tag_print_log_item ON tag_print_log(stock_item_id, printed_at);
