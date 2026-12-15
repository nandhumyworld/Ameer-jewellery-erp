const { db, initDb } = require('./db');

function seedIfEmpty() {
  initDb();
  const count = db.prepare('SELECT COUNT(*) as c FROM stock_items').get().c;
  if (count > 0) return { seeded: false, count };

  const sampleStock = [
    // Gold 916 Rings - TRAY-A1
    { item_code: 'RG-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Ring', category_prefix: 'RG', item_name: 'Casting Ladies Peacock Ring', gross_wt: 4.350, stone_wt: 0.250, va_percent: 12, making_charge: 0, huid: 'A9K2M1', tray_location: 'TRAY-A1', status: 'AVAILABLE' },
    { item_code: 'RG-002', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Ring', category_prefix: 'RG', item_name: 'Gents Plain Band Ring', gross_wt: 6.120, stone_wt: 0, va_percent: 10, making_charge: 0, huid: 'B7P4N8', tray_location: 'TRAY-A1', status: 'AVAILABLE' },
    { item_code: 'RG-003', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Ring', category_prefix: 'RG', item_name: 'Nवरत्न Gents Stone Ring', gross_wt: 8.400, stone_wt: 0.900, va_percent: 14, making_charge: 450, huid: 'C3X9Q2', tray_location: 'TRAY-A1', status: 'AVAILABLE' },
    { item_code: 'RG-004', stock_type: 'RETAIL', metal_type: 'Gold 18K', category: 'Ring', category_prefix: 'RG', item_name: '18K Rose Gold CZ Solitaire Ring', gross_wt: 3.280, stone_wt: 0.420, va_percent: 16, making_charge: 600, huid: 'D8L5W4', tray_location: 'TRAY-A1', status: 'AVAILABLE' },
    { item_code: 'RG-005', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Ring', category_prefix: 'RG', item_name: 'Vanki Bridal Ring', gross_wt: 5.640, stone_wt: 0.140, va_percent: 14, making_charge: 0, huid: 'E2M6T7', tray_location: 'TRAY-A1', status: 'AT_KARIGAR' },

    // Gold 916 Chains - TRAY-A2
    { item_code: 'CH-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Chain', category_prefix: 'CH', item_name: 'Saradu Rope Chain 24"', gross_wt: 16.050, stone_wt: 0, va_percent: 9, making_charge: 0, huid: 'F4H8K9', tray_location: 'TRAY-A2', status: 'AVAILABLE' },
    { item_code: 'CH-002', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Chain', category_prefix: 'CH', item_name: 'Box Mugappu Chain 22"', gross_wt: 24.300, stone_wt: 0.300, va_percent: 11, making_charge: 0, huid: 'G1R3V5', tray_location: 'TRAY-A2', status: 'AVAILABLE' },
    { item_code: 'CH-003', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Chain', category_prefix: 'CH', item_name: 'Lotus Fancy Chain 18"', gross_wt: 12.180, stone_wt: 0, va_percent: 10.5, making_charge: 0, huid: 'H6T2Y8', tray_location: 'TRAY-A2', status: 'AVAILABLE' },
    { item_code: 'CH-004', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Chain', category_prefix: 'CH', item_name: 'Thali Kodi Traditional Chain', gross_wt: 32.000, stone_wt: 0, va_percent: 8.5, making_charge: 0, huid: 'J9N4Z1', tray_location: 'TRAY-A2', status: 'AVAILABLE' },

    // Gold 916 Earrings / Studs - TRAY-B1
    { item_code: 'ER-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Earring', category_prefix: 'ER', item_name: 'Kemp Jhumka Bridal Pair', gross_wt: 11.850, stone_wt: 1.150, va_percent: 15, making_charge: 500, huid: 'K5P7B3', tray_location: 'TRAY-B1', status: 'AVAILABLE' },
    { item_code: 'ER-002', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Earring', category_prefix: 'ER', item_name: '7-Stone Diamond-Look Studs', gross_wt: 4.120, stone_wt: 0.320, va_percent: 14, making_charge: 300, huid: 'L8Q1C6', tray_location: 'TRAY-B1', status: 'AVAILABLE' },
    { item_code: 'ER-003', stock_type: 'RETAIL', metal_type: 'Gold 18K', category: 'Earring', category_prefix: 'ER', item_name: '18K Casting Drops', gross_wt: 3.650, stone_wt: 0.150, va_percent: 15, making_charge: 0, huid: 'M2S9D4', tray_location: 'TRAY-B1', status: 'AVAILABLE' },
    { item_code: 'ER-004', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Earring', category_prefix: 'ER', item_name: 'Mattal Ear Chain Pair', gross_wt: 8.450, stone_wt: 0.250, va_percent: 13, making_charge: 0, huid: 'N7W3F2', tray_location: 'TRAY-B1', status: 'POLISH' },

    // Gold 916 Bangles - TRAY-B2
    { item_code: 'BG-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Bangle', category_prefix: 'BG', item_name: 'Chettinad Kappu Bangle (2.4)', gross_wt: 18.240, stone_wt: 0, va_percent: 11, making_charge: 0, huid: 'P3Y6G8', tray_location: 'TRAY-B2', status: 'AVAILABLE' },
    { item_code: 'BG-002', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Bangle', category_prefix: 'BG', item_name: 'CNC Machine Cut Bangle Pair', gross_wt: 24.600, stone_wt: 0, va_percent: 10, making_charge: 0, huid: 'Q4Z8H1', tray_location: 'TRAY-B2', status: 'AVAILABLE' },
    { item_code: 'BG-003', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Bangle', category_prefix: 'BG', item_name: 'Lakshmi Kasu Bangle (2.6)', gross_wt: 20.150, stone_wt: 0, va_percent: 13.5, making_charge: 0, huid: 'R9A2J5', tray_location: 'TRAY-B2', status: 'AVAILABLE' },

    // Gold 916 Necklace & Haram - TRAY-C1
    { item_code: 'NK-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Necklace', category_prefix: 'NK', item_name: 'Temple Lakshmi Attigai Necklace', gross_wt: 34.800, stone_wt: 2.300, va_percent: 16, making_charge: 1200, huid: 'S1B5K7', tray_location: 'TRAY-C1', status: 'AVAILABLE' },
    { item_code: 'NK-002', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Necklace', category_prefix: 'NK', item_name: 'Mango Mala Haram 24"', gross_wt: 48.500, stone_wt: 3.100, va_percent: 15, making_charge: 1500, huid: 'T6C9L4', tray_location: 'TRAY-C1', status: 'AVAILABLE' },
    { item_code: 'PD-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Pendant', category_prefix: 'PD', item_name: 'Om Ganesha Gold Pendant', gross_wt: 3.900, stone_wt: 0, va_percent: 12, making_charge: 0, huid: 'U2D4M8', tray_location: 'TRAY-C1', status: 'AVAILABLE' },
    { item_code: 'BR-001', stock_type: 'RETAIL', metal_type: 'Gold 916', category: 'Bracelet', category_prefix: 'BR', item_name: 'Gents Curb Link Bracelet', gross_wt: 14.500, stone_wt: 0, va_percent: 10, making_charge: 0, huid: 'V8E7N3', tray_location: 'TRAY-A2', status: 'AVAILABLE' },

    // Silver Retail & Bulk/Wholesale Stock - SILVER-1
    { item_code: 'SL-001', stock_type: 'RETAIL', metal_type: 'Silver', category: 'Anklet', category_prefix: 'SL', item_name: '925 Silver Fancy Golusu Pair', gross_wt: 42.500, stone_wt: 0, va_percent: 18, making_charge: 450, huid: '', tray_location: 'SILVER-1', status: 'AVAILABLE' },
    { item_code: 'SL-002', stock_type: 'BULK', metal_type: 'Silver', category: 'Pooja Silver', category_prefix: 'SL', item_name: 'Silver Kamatchi Vilakku (Lot)', gross_wt: 650.000, stone_wt: 0, va_percent: 12, making_charge: 25, huid: '', tray_location: 'SILVER-1', status: 'AVAILABLE', quantity: 10 },
    { item_code: 'SL-003', stock_type: 'BULK', metal_type: 'Silver', category: 'Silver Coin', category_prefix: 'SL', item_name: '10g Pure Silver Laxmi Coins', gross_wt: 250.000, stone_wt: 0, va_percent: 5, making_charge: 40, huid: '', tray_location: 'SILVER-1', status: 'AVAILABLE', quantity: 25 },
    { item_code: 'CN-001', stock_type: 'BULK', metal_type: 'Gold 916', category: 'Gold Coin', category_prefix: 'CN', item_name: '2g 916 Lakshmi Gold Coins', gross_wt: 20.000, stone_wt: 0, va_percent: 4, making_charge: 150, huid: 'W3F1P9', tray_location: 'TRAY-C1', status: 'AVAILABLE', quantity: 10 }
  ];

  const insertStock = db.prepare(`
    INSERT INTO stock_items (
      item_code, stock_type, metal_type, category, category_prefix, item_name,
      gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
      huid, tray_location, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertStockTx = db.transaction(() => {
    for (const s of sampleStock) {
      const net = Number(Math.max(0, s.gross_wt - s.stone_wt).toFixed(3));
      insertStock.run(
        s.item_code, s.stock_type, s.metal_type, s.category, s.category_prefix, s.item_name,
        s.gross_wt, s.stone_wt, net, s.quantity || 1, s.va_percent, s.making_charge,
        s.huid, s.tray_location, s.status
      );
    }
  });
  insertStockTx();

  // Seed sample Customer Orders / Advances
  db.prepare(`
    INSERT INTO customer_orders (
      order_no, customer_name, customer_phone, metal_type, item_description,
      estimated_wt, advance_amount, payment_mode, is_rate_locked, locked_rate, delivery_date, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'ORD-2026-001', 'Karthikeyan S', '9842355678', 'Gold 916',
    'Custom Wedding Thali Chain 32g with Lakshmi Mugappu', 32.000, 50000, 'UPI', 1, 7450,
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), 'PENDING', 'Rate locked @ ₹7,450/g'
  );

  db.prepare(`
    INSERT INTO customer_orders (
      order_no, customer_name, customer_phone, metal_type, item_description,
      estimated_wt, advance_amount, payment_mode, is_rate_locked, locked_rate, delivery_date, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'ORD-2026-002', 'Meenakshi Sundaram', '9443122334', 'Gold 916',
    'Bridal Kemp Haram Set', 45.000, 75000, 'CASH', 0, 0,
    new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10), 'READY', 'Ready for delivery'
  );

  // Seed sample Karigars
  const k1 = db.prepare(`INSERT INTO karigars (name, phone, specialty) VALUES (?, ?, ?)`).run('Selvam Aachari', '9842011122', 'Temple & Haram Work').lastInsertRowid;
  const k2 = db.prepare(`INSERT INTO karigars (name, phone, specialty) VALUES (?, ?, ?)`).run('Murugan Goldsmith', '9789033344', 'Chains & Rings').lastInsertRowid;

  db.prepare(`
    INSERT INTO karigar_transactions (karigar_id, txn_type, metal_type, description, gross_wt, touch_percent, pure_wt, making_amount)
    VALUES (?, 'ISSUE_GOLD', 'Gold', 'Issued 24K Bullion Bar for Bridal Haram', 50.000, 99.5, 49.750, 0)
  `).run(k1);
  db.prepare(`
    INSERT INTO karigar_transactions (karigar_id, txn_type, metal_type, description, gross_wt, touch_percent, pure_wt, making_amount)
    VALUES (?, 'RECEIVE_JEWELLERY', 'Gold', 'Received Finished Attigai (Net 32.5g @ 92% touch)', 32.500, 92.0, 29.900, 14500)
  `).run(k1);
  db.prepare(`
    INSERT INTO karigar_transactions (karigar_id, txn_type, metal_type, description, gross_wt, touch_percent, pure_wt, making_amount)
    VALUES (?, 'ISSUE_GOLD', 'Gold', 'Issued 916 Cut Gold for Vanki Ring', 15.000, 91.6, 13.740, 0)
  `).run(k2);

  // Seed sample Old Gold Melting Stock
  db.prepare(`
    INSERT INTO old_gold_ledger (bill_no, customer_name, metal_type, description, gross_wt, stone_dust_wt, net_wt, melting_percent, pure_wt, rate_per_gram, exchange_value, status)
    VALUES ('AJ-2026-001', 'Ramesh Babu', 'Gold', 'Old Broken 916 Chain', 10.500, 0.200, 10.300, 8.0, 9.476, 7450, 70596, 'IN_BOX')
  `).run();

  // Seed sample Cash Book opening entry for today
  db.prepare(`
    INSERT INTO cash_book (entry_type, category, description, amount, ref_no)
    VALUES ('OPENING', 'Opening Drawer', 'Morning Cash Drawer Opening Balance', 25000, 'OPEN')
  `).run();

  // Seed an active Audit Session so Multi-Staff Audit is immediately ready to test
  db.prepare(`
    INSERT INTO audit_sessions (title, tray_filter, category_filter, status)
    VALUES ('Daily Closing Tray Audit', 'ALL', 'ALL', 'ACTIVE')
  `).run();

  return { seeded: true, count: sampleStock.length };
}

if (require.main === module) {
  const res = seedIfEmpty();
  console.log('Seed result:', res);
}

module.exports = { seedIfEmpty };
