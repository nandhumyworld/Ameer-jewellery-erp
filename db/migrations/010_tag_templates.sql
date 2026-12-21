-- =====================================================================
-- 010 - Tag templates (client meeting, Dec 2026). The tag designer becomes a canvas: every text,
-- field and barcode is a box placed at an exact X/Y (mm) with its own size and boldness. Several
-- named templates (Gold / Silver / Imitation / any); the print window lets you choose one.
-- width_mm is the TOTAL label width INCLUDING the tail (the old designer printed width + tail,
-- which is why printed tags did not match). Positions are measured from the top-left of the
-- printable part (the tail is never printed on). offset_x/y_mm shift the whole print to calibrate
-- a printer. The old single tag_settings row is left in place but no longer used.
-- =====================================================================
CREATE TABLE tag_templates (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  metal_type  TEXT NOT NULL DEFAULT 'ALL' CHECK (metal_type IN ('ALL', 'Gold', 'Silver', 'Imitation')),
  width_mm    NUMERIC(6,2) NOT NULL DEFAULT 80 CHECK (width_mm BETWEEN 10 AND 200),
  height_mm   NUMERIC(6,2) NOT NULL DEFAULT 11 CHECK (height_mm BETWEEN 5 AND 100),
  tail_mm     NUMERIC(6,2) NOT NULL DEFAULT 30 CHECK (tail_mm >= 0),
  tail_side   TEXT NOT NULL DEFAULT 'RIGHT' CHECK (tail_side IN ('RIGHT', 'LEFT')),
  offset_x_mm NUMERIC(6,2) NOT NULL DEFAULT 0,
  offset_y_mm NUMERIC(6,2) NOT NULL DEFAULT 0,
  elements    JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  created_by  TEXT NOT NULL DEFAULT '',
  updated_by  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tail_mm < width_mm)
);
CREATE UNIQUE INDEX idx_tag_templates_name ON tag_templates (lower(name));
CREATE UNIQUE INDEX idx_tag_templates_default ON tag_templates (metal_type) WHERE is_default;

INSERT INTO tag_templates (name, metal_type, is_default, created_by, elements) VALUES
  ('Gold Tag', 'Gold', true, 'system', '[{"type": "field", "field": "gross_wt", "x": 0.8, "y": 0.5, "w": 15, "h": 3, "font_pt": 7, "bold": true, "align": "left", "prefix": "G:", "suffix": "", "decimals": 3}, {"type": "field", "field": "purity", "x": 16, "y": 0.5, "w": 8.4, "h": 3, "font_pt": 7, "bold": true, "align": "right", "prefix": "", "suffix": ""}, {"type": "field", "field": "item_name", "x": 0.8, "y": 3.4, "w": 23.6, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 0.8, "y": 6.6, "w": 15, "h": 3.9}, {"type": "field", "field": "item_code", "x": 16, "y": 7.4, "w": 8.4, "h": 2.6, "font_pt": 6, "bold": true, "align": "right", "prefix": "", "suffix": ""}, {"type": "text", "text": "AMS", "x": 26, "y": 0.5, "w": 10, "h": 3, "font_pt": 7, "bold": true, "align": "left"}, {"type": "field", "field": "huid", "x": 36, "y": 0.6, "w": 13.2, "h": 2.8, "font_pt": 5, "bold": false, "align": "right", "prefix": "HUID:", "suffix": ""}, {"type": "field", "field": "item_code", "x": 26, "y": 3.4, "w": 12, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 26, "y": 6.6, "w": 23, "h": 3.9}]'::jsonb),
  ('Silver Tag', 'Silver', true, 'system', '[{"type": "field", "field": "gross_wt", "x": 0.8, "y": 0.5, "w": 15, "h": 3, "font_pt": 7, "bold": true, "align": "left", "prefix": "G:", "suffix": "", "decimals": 3}, {"type": "field", "field": "purity", "x": 16, "y": 0.5, "w": 8.4, "h": 3, "font_pt": 7, "bold": true, "align": "right", "prefix": "", "suffix": ""}, {"type": "field", "field": "item_name", "x": 0.8, "y": 3.4, "w": 23.6, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 0.8, "y": 6.6, "w": 15, "h": 3.9}, {"type": "field", "field": "item_code", "x": 16, "y": 7.4, "w": 8.4, "h": 2.6, "font_pt": 6, "bold": true, "align": "right", "prefix": "", "suffix": ""}, {"type": "text", "text": "AMS", "x": 26, "y": 0.5, "w": 10, "h": 3, "font_pt": 7, "bold": true, "align": "left"}, {"type": "field", "field": "huid", "x": 36, "y": 0.6, "w": 13.2, "h": 2.8, "font_pt": 5, "bold": false, "align": "right", "prefix": "HUID:", "suffix": ""}, {"type": "field", "field": "item_code", "x": 26, "y": 3.4, "w": 12, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 26, "y": 6.6, "w": 23, "h": 3.9}]'::jsonb),
  ('Imitation Tag', 'Imitation', true, 'system', '[{"type": "field", "field": "fixed_price", "x": 0.8, "y": 0.5, "w": 23.6, "h": 3, "font_pt": 7, "bold": true, "align": "left", "prefix": "MRP: ₹", "suffix": ""}, {"type": "field", "field": "item_name", "x": 0.8, "y": 3.4, "w": 23.6, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 0.8, "y": 6.6, "w": 15, "h": 3.9}, {"type": "field", "field": "item_code", "x": 16, "y": 7.4, "w": 8.4, "h": 2.6, "font_pt": 6, "bold": true, "align": "right", "prefix": "", "suffix": ""}, {"type": "text", "text": "AMS", "x": 26, "y": 0.5, "w": 10, "h": 3, "font_pt": 7, "bold": true, "align": "left"}, {"type": "field", "field": "item_code", "x": 26, "y": 3.4, "w": 12, "h": 2.8, "font_pt": 6, "bold": true, "align": "left", "prefix": "", "suffix": ""}, {"type": "barcode", "field": "item_code", "x": 26, "y": 6.6, "w": 23, "h": 3.9}]'::jsonb);
