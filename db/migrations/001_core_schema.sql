-- =====================================================================
-- 001 - Core schema (ported from the original SQLite db.js)
-- Money: NUMERIC(14,2)  Weights: NUMERIC(12,3)  Time: TIMESTAMPTZ (IST session)
--
-- TAG NUMBER RULES (client requirement - critical):
--   * stock_items.item_code is UNIQUE forever, stored uppercase/trimmed.
--   * Stock rows can NEVER be deleted (trigger). Remove = "retire" (retired_at set).
--   * item_code can never be changed after creation (trigger).
--   * item_code_counters only ever goes up, so generated codes are never reused,
--     including codes of retired items and codes brought in by Excel import.
-- =====================================================================

-- ---------- Settings ----------
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tag_settings (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  tag_width_mm    NUMERIC(8,2) NOT NULL DEFAULT 50,
  tag_height_mm   NUMERIC(8,2) NOT NULL DEFAULT 15,
  tail_length_mm  NUMERIC(8,2) NOT NULL DEFAULT 30,
  barcode_count   INTEGER NOT NULL DEFAULT 2,
  front_offset_x  NUMERIC(8,2) NOT NULL DEFAULT 0,
  front_offset_y  NUMERIC(8,2) NOT NULL DEFAULT 0,
  back_offset_x   NUMERIC(8,2) NOT NULL DEFAULT 0,
  back_offset_y   NUMERIC(8,2) NOT NULL DEFAULT 0,
  font_size_pt    NUMERIC(6,2) NOT NULL DEFAULT 7,
  show_shop_name  INTEGER NOT NULL DEFAULT 1,
  show_barcode    INTEGER NOT NULL DEFAULT 1,
  show_item_code  INTEGER NOT NULL DEFAULT 1,
  show_gross_wt   INTEGER NOT NULL DEFAULT 1,
  show_net_wt     INTEGER NOT NULL DEFAULT 1,
  show_purity     INTEGER NOT NULL DEFAULT 1,
  show_va         INTEGER NOT NULL DEFAULT 1,
  show_huid       INTEGER NOT NULL DEFAULT 1,
  show_bis_logo   INTEGER NOT NULL DEFAULT 1,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO tag_settings (id) VALUES (1);

CREATE TABLE printer_settings (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  barcode_printer_name TEXT NOT NULL DEFAULT 'TSC TE244',
  barcode_connection   TEXT NOT NULL DEFAULT 'USB_DRIVER' CHECK (barcode_connection IN ('USB_DRIVER', 'LAN_RAW')),
  barcode_lan_ip       TEXT NOT NULL DEFAULT '192.168.1.101',
  barcode_lan_port     INTEGER NOT NULL DEFAULT 9100,
  thermal_printer_name TEXT NOT NULL DEFAULT '80mm Thermal Receipt Printer',
  thermal_mode         TEXT NOT NULL DEFAULT 'USB' CHECK (thermal_mode IN ('USB', 'BLUETOOTH', 'LAN')),
  thermal_lan_ip       TEXT NOT NULL DEFAULT '192.168.1.100',
  thermal_lan_port     INTEGER NOT NULL DEFAULT 9100,
  thermal_bt_device    TEXT NOT NULL DEFAULT '',
  thermal_paper_width  INTEGER NOT NULL DEFAULT 80,
  a4_printer_name      TEXT NOT NULL DEFAULT 'A4 Laser / Inkjet Printer',
  a4_paper_size        TEXT NOT NULL DEFAULT 'A4' CHECK (a4_paper_size IN ('A4', 'A5')),
  a4_orientation       TEXT NOT NULL DEFAULT 'portrait' CHECK (a4_orientation IN ('portrait', 'landscape')),
  a4_copies            INTEGER NOT NULL DEFAULT 1,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO printer_settings (id) VALUES (1);

-- ---------- Stock (tag numbers) ----------
CREATE TABLE stock_items (
  id              BIGSERIAL PRIMARY KEY,
  item_code       TEXT NOT NULL,
  stock_type      TEXT NOT NULL DEFAULT 'RETAIL' CHECK (stock_type IN ('RETAIL', 'BULK')),
  metal_type      TEXT NOT NULL,
  category        TEXT NOT NULL,
  category_prefix TEXT NOT NULL,
  item_name       TEXT NOT NULL,
  gross_wt        NUMERIC(12,3) NOT NULL DEFAULT 0,
  stone_wt        NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_wt          NUMERIC(12,3) NOT NULL DEFAULT 0,
  quantity        INTEGER NOT NULL DEFAULT 1,
  va_percent      NUMERIC(7,3) NOT NULL DEFAULT 0,
  making_charge   NUMERIC(14,2) NOT NULL DEFAULT 0,
  huid            TEXT NOT NULL DEFAULT '',
  tray_location   TEXT NOT NULL DEFAULT 'TRAY-A1',
  status          TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'SOLD', 'AT_KARIGAR', 'POLISH', 'DISPLAY')),
  photo_url       TEXT NOT NULL DEFAULT '',
  created_by      TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sold_at         TIMESTAMPTZ,
  -- Retire (soft remove). A retired item is hidden everywhere but kept forever.
  retired_at      TIMESTAMPTZ,
  retired_by      TEXT,
  retired_reason  TEXT,
  CONSTRAINT stock_items_item_code_unique UNIQUE (item_code),
  CONSTRAINT stock_items_item_code_format CHECK (item_code = upper(btrim(item_code)) AND item_code <> '')
);

-- Same prefix + same number is the same tag, whatever the zero-padding (RG-5 = RG-005 = RG-0005).
CREATE UNIQUE INDEX ux_stock_items_tag_number
  ON stock_items ((substring(item_code from '^([A-Z0-9]+)-[0-9]{1,15}$')),
                  ((substring(item_code from '^[A-Z0-9]+-([0-9]{1,15})$'))::BIGINT))
  WHERE item_code ~ '^[A-Z0-9]+-[0-9]{1,15}$';

CREATE INDEX idx_stock_status   ON stock_items(status);
CREATE INDEX idx_stock_tray     ON stock_items(tray_location);
CREATE INDEX idx_stock_category ON stock_items(category);
CREATE INDEX idx_stock_created  ON stock_items(created_at);
CREATE INDEX idx_stock_active   ON stock_items(id) WHERE retired_at IS NULL;

-- History of every retire / restore action
CREATE TABLE stock_retire_log (
  id            BIGSERIAL PRIMARY KEY,
  stock_item_id BIGINT NOT NULL REFERENCES stock_items(id) ON DELETE RESTRICT,
  item_code     TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('RETIRE', 'RESTORE')),
  reason        TEXT NOT NULL DEFAULT '',
  done_by       TEXT NOT NULL DEFAULT '',
  done_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_retire_log_item ON stock_retire_log(stock_item_id);

-- Highest number ever used per tag prefix (RG -> 57 means RG-057 was the last).
CREATE TABLE item_code_counters (
  prefix      TEXT PRIMARY KEY,
  last_number BIGINT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Block hard deletes of stock items: they can only be retired.
CREATE FUNCTION stock_items_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Stock items cannot be deleted (tag %). Retire the item instead.', OLD.item_code
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_items_no_delete
  BEFORE DELETE ON stock_items
  FOR EACH ROW EXECUTE FUNCTION stock_items_block_delete();

-- Block changing a tag number after it is created.
CREATE FUNCTION stock_items_block_code_change() RETURNS trigger AS $$
BEGIN
  IF NEW.item_code IS DISTINCT FROM OLD.item_code THEN
    RAISE EXCEPTION 'Tag number % cannot be changed once created.', OLD.item_code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_items_code_immutable
  BEFORE UPDATE OF item_code ON stock_items
  FOR EACH ROW EXECUTE FUNCTION stock_items_block_code_change();

-- Every inserted tag (generated, typed in, or imported) raises its prefix counter,
-- so the generator always continues ABOVE every tag that has ever existed.
CREATE FUNCTION stock_items_bump_counter() RETURNS trigger AS $$
DECLARE
  m TEXT[];
BEGIN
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

CREATE TRIGGER trg_stock_items_bump_counter
  AFTER INSERT ON stock_items
  FOR EACH ROW EXECUTE FUNCTION stock_items_bump_counter();

-- ---------- Customer orders / advances ----------
CREATE TABLE customer_orders (
  id               BIGSERIAL PRIMARY KEY,
  order_no         TEXT NOT NULL UNIQUE,
  customer_name    TEXT NOT NULL,
  customer_phone   TEXT NOT NULL,
  metal_type       TEXT NOT NULL,
  item_description TEXT NOT NULL,
  estimated_wt     NUMERIC(12,3) NOT NULL DEFAULT 0,
  advance_amount   NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_mode     TEXT NOT NULL DEFAULT 'CASH',
  is_rate_locked   INTEGER NOT NULL DEFAULT 0,
  locked_rate      NUMERIC(12,2) NOT NULL DEFAULT 0,
  delivery_date    DATE,
  status           TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'READY', 'ADJUSTED', 'CANCELLED')),
  adjusted_bill_no TEXT,
  notes            TEXT NOT NULL DEFAULT '',
  created_by       TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Estimate slips (do NOT deduct stock) ----------
CREATE TABLE estimates (
  id                BIGSERIAL PRIMARY KEY,
  estimate_no       TEXT NOT NULL UNIQUE,
  customer_name     TEXT NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone    TEXT NOT NULL DEFAULT '',
  items_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal          NUMERIC(14,2) NOT NULL DEFAULT 0,
  old_gold_total    NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_total         NUMERIC(14,2) NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONVERTED', 'CANCELLED')),
  converted_bill_no TEXT,
  created_by        TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Bills ----------
CREATE TABLE bills (
  id               BIGSERIAL PRIMARY KEY,
  bill_no          TEXT NOT NULL UNIQUE,
  customer_name    TEXT NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone   TEXT NOT NULL DEFAULT '',
  customer_gstin   TEXT NOT NULL DEFAULT '',
  subtotal         NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount         NUMERIC(14,2) NOT NULL DEFAULT 0,
  taxable_amount   NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount     NUMERIC(14,2) NOT NULL DEFAULT 0,
  old_gold_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
  advance_adjusted NUMERIC(14,2) NOT NULL DEFAULT 0,
  advance_order_no TEXT NOT NULL DEFAULT '',
  net_payable      NUMERIC(14,2) NOT NULL DEFAULT 0,
  pay_cash         NUMERIC(14,2) NOT NULL DEFAULT 0,
  pay_upi          NUMERIC(14,2) NOT NULL DEFAULT 0,
  pay_card         NUMERIC(14,2) NOT NULL DEFAULT 0,
  pay_old_gold     NUMERIC(14,2) NOT NULL DEFAULT 0,
  pay_credit       NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit_balance   NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_by       TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_bills_created ON bills(created_at);

CREATE TABLE bill_items (
  id            BIGSERIAL PRIMARY KEY,
  bill_id       BIGINT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  stock_item_id BIGINT REFERENCES stock_items(id) ON DELETE RESTRICT,
  item_code     TEXT NOT NULL,
  item_name     TEXT NOT NULL,
  metal_type    TEXT NOT NULL,
  category      TEXT NOT NULL,
  gross_wt      NUMERIC(12,3) NOT NULL DEFAULT 0,
  stone_wt      NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_wt        NUMERIC(12,3) NOT NULL DEFAULT 0,
  quantity      INTEGER NOT NULL DEFAULT 1,
  rate_per_gram NUMERIC(12,2) NOT NULL DEFAULT 0,
  va_percent    NUMERIC(7,3) NOT NULL DEFAULT 0,
  making_charge NUMERIC(14,2) NOT NULL DEFAULT 0,
  huid          TEXT NOT NULL DEFAULT '',
  line_total    NUMERIC(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX idx_bill_items_bill ON bill_items(bill_id);

-- ---------- Old gold / silver melting ledger ----------
CREATE TABLE old_gold_ledger (
  id              BIGSERIAL PRIMARY KEY,
  bill_no         TEXT NOT NULL DEFAULT '',
  customer_name   TEXT NOT NULL DEFAULT '',
  metal_type      TEXT NOT NULL DEFAULT 'Gold',
  description     TEXT NOT NULL DEFAULT 'Old Gold Exchange',
  gross_wt        NUMERIC(12,3) NOT NULL DEFAULT 0,
  stone_dust_wt   NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_wt          NUMERIC(12,3) NOT NULL DEFAULT 0,
  melting_percent NUMERIC(7,3) NOT NULL DEFAULT 0,
  pure_wt         NUMERIC(12,3) NOT NULL DEFAULT 0,
  rate_per_gram   NUMERIC(12,2) NOT NULL DEFAULT 0,
  exchange_value  NUMERIC(14,2) NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'IN_BOX' CHECK (status IN ('IN_BOX', 'SENT_FOR_MELT', 'MELTED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_old_gold_bill ON old_gold_ledger(bill_no);

-- ---------- Multi-staff stock audit ----------
CREATE TABLE audit_sessions (
  id              BIGSERIAL PRIMARY KEY,
  title           TEXT NOT NULL,
  tray_filter     TEXT NOT NULL DEFAULT 'ALL',
  category_filter TEXT NOT NULL DEFAULT 'ALL',
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED')),
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);

CREATE TABLE audit_scans (
  id            BIGSERIAL PRIMARY KEY,
  session_id    BIGINT NOT NULL REFERENCES audit_sessions(id) ON DELETE CASCADE,
  stock_item_id BIGINT NOT NULL REFERENCES stock_items(id) ON DELETE RESTRICT,
  item_code     TEXT NOT NULL,
  scanned_by    TEXT NOT NULL,
  tray_location TEXT NOT NULL,
  scan_method   TEXT NOT NULL DEFAULT 'BARCODE',
  scanned_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, stock_item_id)
);
CREATE INDEX idx_audit_scans_session ON audit_scans(session_id);

-- ---------- Night closing ----------
CREATE TABLE daily_closings (
  id                       BIGSERIAL PRIMARY KEY,
  closing_date             DATE NOT NULL UNIQUE,
  gold_opening             NUMERIC(12,3) NOT NULL DEFAULT 0,
  gold_added               NUMERIC(12,3) NOT NULL DEFAULT 0,
  gold_sold                NUMERIC(12,3) NOT NULL DEFAULT 0,
  gold_expected            NUMERIC(12,3) NOT NULL DEFAULT 0,
  gold_actual              NUMERIC(12,3) NOT NULL DEFAULT 0,
  silver_opening           NUMERIC(12,3) NOT NULL DEFAULT 0,
  silver_added             NUMERIC(12,3) NOT NULL DEFAULT 0,
  silver_sold              NUMERIC(12,3) NOT NULL DEFAULT 0,
  silver_expected          NUMERIC(12,3) NOT NULL DEFAULT 0,
  silver_actual            NUMERIC(12,3) NOT NULL DEFAULT 0,
  old_gold_opening         NUMERIC(12,3) NOT NULL DEFAULT 0,
  old_gold_added           NUMERIC(12,3) NOT NULL DEFAULT 0,
  old_gold_expected        NUMERIC(12,3) NOT NULL DEFAULT 0,
  old_gold_actual          NUMERIC(12,3) NOT NULL DEFAULT 0,
  cash_expected            NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_actual              NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_variance            NUMERIC(14,2) NOT NULL DEFAULT 0,
  unbilled_estimates_count INTEGER NOT NULL DEFAULT 0,
  backup_file              TEXT NOT NULL DEFAULT '',
  notes                    TEXT NOT NULL DEFAULT '',
  closed_by                TEXT NOT NULL DEFAULT '',
  closed_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Karigar (goldsmith) ledger ----------
CREATE TABLE karigars (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  phone      TEXT NOT NULL DEFAULT '',
  specialty  TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE karigar_transactions (
  id            BIGSERIAL PRIMARY KEY,
  karigar_id    BIGINT NOT NULL REFERENCES karigars(id) ON DELETE CASCADE,
  txn_type      TEXT NOT NULL CHECK (txn_type IN ('ISSUE_GOLD', 'RECEIVE_JEWELLERY', 'MAKING_PAID')),
  metal_type    TEXT NOT NULL DEFAULT 'Gold',
  description   TEXT NOT NULL,
  gross_wt      NUMERIC(12,3) NOT NULL DEFAULT 0,
  touch_percent NUMERIC(7,3) NOT NULL DEFAULT 100,
  pure_wt       NUMERIC(12,3) NOT NULL DEFAULT 0,
  making_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_karigar_txn_karigar ON karigar_transactions(karigar_id);

-- ---------- Daily cash book ----------
CREATE TABLE cash_book (
  id          BIGSERIAL PRIMARY KEY,
  entry_type  TEXT NOT NULL CHECK (entry_type IN ('OPENING', 'RECEIPT', 'PAYMENT')),
  category    TEXT NOT NULL DEFAULT 'General',
  description TEXT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  ref_no      TEXT NOT NULL DEFAULT '',
  entry_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_cash_book_date ON cash_book(entry_date);
