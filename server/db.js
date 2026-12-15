const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const backupsDir = path.join(__dirname, '..', 'backups');
if (!fs.existsSync(backupsDir)) {
  fs.mkdirSync(backupsDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'ameer_jewellery.db');
const db = new Database(dbPath);

// Enable WAL mode for fast concurrent LAN reads/writes from multiple staff devices
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

function initDb() {
  db.exec(`
    -- Shop settings & daily rates
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    -- Dedicated TSC TE244 Tag Designer settings
    CREATE TABLE IF NOT EXISTS tag_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      tag_width_mm REAL NOT NULL DEFAULT 50,
      tag_height_mm REAL NOT NULL DEFAULT 15,
      tail_length_mm REAL NOT NULL DEFAULT 30,
      barcode_count INTEGER NOT NULL DEFAULT 2,
      front_offset_x REAL NOT NULL DEFAULT 0,
      front_offset_y REAL NOT NULL DEFAULT 0,
      back_offset_x REAL NOT NULL DEFAULT 0,
      back_offset_y REAL NOT NULL DEFAULT 0,
      font_size_pt REAL NOT NULL DEFAULT 7,
      show_shop_name INTEGER NOT NULL DEFAULT 1,
      show_barcode INTEGER NOT NULL DEFAULT 1,
      show_item_code INTEGER NOT NULL DEFAULT 1,
      show_gross_wt INTEGER NOT NULL DEFAULT 1,
      show_net_wt INTEGER NOT NULL DEFAULT 1,
      show_purity INTEGER NOT NULL DEFAULT 1,
      show_va INTEGER NOT NULL DEFAULT 1,
      show_huid INTEGER NOT NULL DEFAULT 1,
      show_bis_logo INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    -- Stock items (supports Retail single-piece and Bulk/Wholesale weight/qty)
    CREATE TABLE IF NOT EXISTS stock_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_code TEXT NOT NULL UNIQUE,
      stock_type TEXT NOT NULL DEFAULT 'RETAIL' CHECK (stock_type IN ('RETAIL', 'BULK')),
      metal_type TEXT NOT NULL,
      category TEXT NOT NULL,
      category_prefix TEXT NOT NULL,
      item_name TEXT NOT NULL,
      gross_wt REAL NOT NULL DEFAULT 0,
      stone_wt REAL NOT NULL DEFAULT 0,
      net_wt REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1,
      va_percent REAL NOT NULL DEFAULT 0,
      making_charge REAL NOT NULL DEFAULT 0,
      huid TEXT DEFAULT '',
      tray_location TEXT NOT NULL DEFAULT 'TRAY-A1',
      status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'SOLD', 'AT_KARIGAR', 'POLISH', 'DISPLAY')),
      photo_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      sold_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_stock_code ON stock_items(item_code);
    CREATE INDEX IF NOT EXISTS idx_stock_status ON stock_items(status);
    CREATE INDEX IF NOT EXISTS idx_stock_tray ON stock_items(tray_location);
    CREATE INDEX IF NOT EXISTS idx_stock_category ON stock_items(category);
    CREATE INDEX IF NOT EXISTS idx_stock_created ON stock_items(created_at);

    -- Customer Orders & Advance Bookings
    CREATE TABLE IF NOT EXISTS customer_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      metal_type TEXT NOT NULL,
      item_description TEXT NOT NULL,
      estimated_wt REAL NOT NULL DEFAULT 0,
      advance_amount REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      is_rate_locked INTEGER NOT NULL DEFAULT 0,
      locked_rate REAL NOT NULL DEFAULT 0,
      delivery_date TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'READY', 'ADJUSTED', 'CANCELLED')),
      adjusted_bill_no TEXT,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Quick Estimate Slips (does NOT deduct stock)
    CREATE TABLE IF NOT EXISTS estimates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      estimate_no TEXT NOT NULL UNIQUE,
      customer_name TEXT DEFAULT 'Walk-in Customer',
      customer_phone TEXT DEFAULT '',
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      old_gold_total REAL NOT NULL DEFAULT 0,
      net_total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONVERTED', 'CANCELLED')),
      converted_bill_no TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Final GST Tax Invoices
    CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_no TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      customer_phone TEXT DEFAULT '',
      customer_gstin TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      taxable_amount REAL NOT NULL DEFAULT 0,
      cgst_amount REAL NOT NULL DEFAULT 0,
      sgst_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      old_gold_amount REAL NOT NULL DEFAULT 0,
      advance_adjusted REAL NOT NULL DEFAULT 0,
      advance_order_no TEXT DEFAULT '',
      net_payable REAL NOT NULL DEFAULT 0,
      pay_cash REAL NOT NULL DEFAULT 0,
      pay_upi REAL NOT NULL DEFAULT 0,
      pay_card REAL NOT NULL DEFAULT 0,
      pay_old_gold REAL NOT NULL DEFAULT 0,
      pay_credit REAL NOT NULL DEFAULT 0,
      paid_total REAL NOT NULL DEFAULT 0,
      credit_balance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_bills_no ON bills(bill_no);
    CREATE INDEX IF NOT EXISTS idx_bills_created ON bills(created_at);

    CREATE TABLE IF NOT EXISTS bill_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
      stock_item_id INTEGER,
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      metal_type TEXT NOT NULL,
      category TEXT NOT NULL,
      gross_wt REAL NOT NULL DEFAULT 0,
      stone_wt REAL NOT NULL DEFAULT 0,
      net_wt REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1,
      rate_per_gram REAL NOT NULL DEFAULT 0,
      va_percent REAL NOT NULL DEFAULT 0,
      making_charge REAL NOT NULL DEFAULT 0,
      huid TEXT DEFAULT '',
      line_total REAL NOT NULL DEFAULT 0
    );

    -- Old Gold / Silver Melting Stock Ledger
    CREATE TABLE IF NOT EXISTS old_gold_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_no TEXT DEFAULT '',
      customer_name TEXT DEFAULT '',
      metal_type TEXT NOT NULL DEFAULT 'Gold',
      description TEXT DEFAULT 'Old Gold Exchange',
      gross_wt REAL NOT NULL DEFAULT 0,
      stone_dust_wt REAL NOT NULL DEFAULT 0,
      net_wt REAL NOT NULL DEFAULT 0,
      melting_percent REAL NOT NULL DEFAULT 0,
      pure_wt REAL NOT NULL DEFAULT 0,
      rate_per_gram REAL NOT NULL DEFAULT 0,
      exchange_value REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'IN_BOX' CHECK (status IN ('IN_BOX', 'SENT_FOR_MELT', 'MELTED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Multi-Staff Stock Audit Sessions & Scans
    CREATE TABLE IF NOT EXISTS audit_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      tray_filter TEXT DEFAULT 'ALL',
      category_filter TEXT DEFAULT 'ALL',
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED')),
      started_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES audit_sessions(id) ON DELETE CASCADE,
      stock_item_id INTEGER NOT NULL,
      item_code TEXT NOT NULL,
      scanned_by TEXT NOT NULL,
      tray_location TEXT NOT NULL,
      scan_method TEXT NOT NULL DEFAULT 'BARCODE',
      scanned_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(session_id, stock_item_id)
    );

    CREATE INDEX IF NOT EXISTS idx_audit_scans_session ON audit_scans(session_id);

    -- Daily Night Closing Records
    CREATE TABLE IF NOT EXISTS daily_closings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closing_date TEXT NOT NULL UNIQUE,
      gold_opening REAL NOT NULL DEFAULT 0,
      gold_added REAL NOT NULL DEFAULT 0,
      gold_sold REAL NOT NULL DEFAULT 0,
      gold_expected REAL NOT NULL DEFAULT 0,
      gold_actual REAL NOT NULL DEFAULT 0,
      silver_opening REAL NOT NULL DEFAULT 0,
      silver_added REAL NOT NULL DEFAULT 0,
      silver_sold REAL NOT NULL DEFAULT 0,
      silver_expected REAL NOT NULL DEFAULT 0,
      silver_actual REAL NOT NULL DEFAULT 0,
      old_gold_opening REAL NOT NULL DEFAULT 0,
      old_gold_added REAL NOT NULL DEFAULT 0,
      old_gold_expected REAL NOT NULL DEFAULT 0,
      old_gold_actual REAL NOT NULL DEFAULT 0,
      cash_expected REAL NOT NULL DEFAULT 0,
      cash_actual REAL NOT NULL DEFAULT 0,
      cash_variance REAL NOT NULL DEFAULT 0,
      unbilled_estimates_count INTEGER NOT NULL DEFAULT 0,
      backup_file TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      closed_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Karigar / Goldsmith Ledger
    CREATE TABLE IF NOT EXISTS karigars (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      specialty TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS karigar_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      karigar_id INTEGER NOT NULL REFERENCES karigars(id) ON DELETE CASCADE,
      txn_type TEXT NOT NULL CHECK (txn_type IN ('ISSUE_GOLD', 'RECEIVE_JEWELLERY', 'MAKING_PAID')),
      metal_type TEXT NOT NULL DEFAULT 'Gold',
      description TEXT NOT NULL,
      gross_wt REAL NOT NULL DEFAULT 0,
      touch_percent REAL NOT NULL DEFAULT 100,
      pure_wt REAL NOT NULL DEFAULT 0,
      making_amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Daily Cash Book
    CREATE TABLE IF NOT EXISTS cash_book (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('OPENING', 'RECEIPT', 'PAYMENT')),
      category TEXT NOT NULL DEFAULT 'General',
      description TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      ref_no TEXT DEFAULT '',
      entry_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- Dedicated 3-Printer Settings & Connection Manager
    CREATE TABLE IF NOT EXISTS printer_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      barcode_printer_name TEXT NOT NULL DEFAULT 'TSC TE244',
      barcode_connection TEXT NOT NULL DEFAULT 'USB_DRIVER' CHECK (barcode_connection IN ('USB_DRIVER', 'LAN_RAW')),
      barcode_lan_ip TEXT NOT NULL DEFAULT '192.168.1.101',
      barcode_lan_port INTEGER NOT NULL DEFAULT 9100,
      thermal_printer_name TEXT NOT NULL DEFAULT '80mm Thermal Receipt Printer',
      thermal_mode TEXT NOT NULL DEFAULT 'USB' CHECK (thermal_mode IN ('USB', 'BLUETOOTH', 'LAN')),
      thermal_lan_ip TEXT NOT NULL DEFAULT '192.168.1.100',
      thermal_lan_port INTEGER NOT NULL DEFAULT 9100,
      thermal_bt_device TEXT NOT NULL DEFAULT '',
      thermal_paper_width INTEGER NOT NULL DEFAULT 80,
      a4_printer_name TEXT NOT NULL DEFAULT 'A4 Laser / Inkjet Printer',
      a4_paper_size TEXT NOT NULL DEFAULT 'A4' CHECK (a4_paper_size IN ('A4', 'A5')),
      a4_orientation TEXT NOT NULL DEFAULT 'portrait' CHECK (a4_orientation IN ('portrait', 'landscape')),
      a4_copies INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );
  `);

  // Ensure default white-label settings exist
  const defaultSettings = [
    ['shop_name', 'AURUM JEWEL POS'],
    ['rate_gold_916', '7450'],
    ['rate_gold_18k', '6120'],
    ['rate_gold_24k', '8110'],
    ['rate_silver', '96'],
    ['admin_pin', '1234'],
    ['opening_cash_today', '25000']
  ];

  const insertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v);
  }

  // White-label migration for existing database records
  db.prepare(`UPDATE settings SET value = 'AURUM JEWEL POS' WHERE key = 'shop_name'`).run();
  db.prepare(`DELETE FROM settings WHERE key IN ('shop_address', 'shop_phone', 'shop_gstin')`).run();

  db.prepare(`INSERT OR IGNORE INTO tag_settings (id) VALUES (1)`).run();
  db.prepare(`INSERT OR IGNORE INTO printer_settings (id) VALUES (1)`).run();
}

module.exports = { db, dbPath, backupsDir, initDb };
