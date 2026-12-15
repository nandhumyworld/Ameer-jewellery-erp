const express = require('express');
const { db } = require('../db');

const router = express.Router();

router.post('/import', (req, res) => {
  const { rows = [] } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'No rows provided for import' });
  }

  const insert = db.prepare(`
    INSERT INTO stock_items (
      item_code, stock_type, metal_type, category, category_prefix, item_name,
      gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
      huid, tray_location, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE')
  `);

  const checkExisting = db.prepare(`SELECT id FROM stock_items WHERE UPPER(item_code) = UPPER(?)`);

  let inserted = 0;
  const skipped = [];

  const tx = db.transaction(() => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const code = String(r.item_code || '').trim().toUpperCase();
      const name = String(r.item_name || '').trim();
      const gross = Number(parseFloat(r.gross_wt) || 0);
      const stone = Number(parseFloat(r.stone_wt) || 0);
      const net = Number(Math.max(0, gross - stone).toFixed(3));

      if (!code || !name || gross <= 0) {
        skipped.push({ row: i + 1, item_code: code || 'N/A', reason: 'Missing code, name, or valid gross weight' });
        continue;
      }

      if (checkExisting.get(code)) {
        skipped.push({ row: i + 1, item_code: code, reason: 'Duplicate item_code already in database' });
        continue;
      }

      const prefix = code.includes('-') ? code.split('-')[0] : String(r.category || 'IT').slice(0, 2).toUpperCase();
      insert.run(
        code,
        String(r.stock_type || 'RETAIL').toUpperCase() === 'BULK' ? 'BULK' : 'RETAIL',
        String(r.metal_type || 'Gold 916').trim(),
        String(r.category || 'Ring').trim(),
        prefix,
        name,
        Number(gross.toFixed(3)),
        Number(stone.toFixed(3)),
        net,
        Math.max(1, parseInt(r.quantity, 10) || 1),
        Number(parseFloat(r.va_percent) || 0),
        Number(parseFloat(r.making_charge) || 0),
        String(r.huid || '').trim().toUpperCase(),
        String(r.tray_location || 'TRAY-A1').trim().toUpperCase()
      );
      inserted++;
    }
  });

  tx();
  res.json({ inserted, skippedCount: skipped.length, skipped });
});

router.get('/export-data', (req, res) => {
  const { type = 'full' } = req.query;

  if (type === 'stock') {
    const stock = db.prepare(`SELECT * FROM stock_items ORDER BY id DESC`).all();
    return res.json({ stock });
  }

  if (type === 'gstr1' || type === 'sales') {
    const bills = db.prepare(`SELECT * FROM bills ORDER BY id DESC`).all();
    const gstr1 = bills.map(b => ({
      Estimate_Bill_No: b.bill_no,
      Bill_Date: b.created_at,
      Customer_Name: b.customer_name,
      Customer_Phone: b.customer_phone,
      Subtotal: b.subtotal,
      Discount: b.discount,
      Total_Amount: b.total_amount,
      Old_Gold_Adjusted: b.old_gold_amount,
      Advance_Adjusted: b.advance_adjusted,
      Net_Payable: b.net_payable,
      Cash_Paid: b.pay_cash,
      UPI_Paid: b.pay_upi,
      Card_Paid: b.pay_card,
      Credit_Balance: b.credit_balance
    }));
    return res.json({ gstr1 });
  }

  // Full multi-sheet backup data
  const stock = db.prepare(`SELECT * FROM stock_items ORDER BY id DESC`).all();
  const bills = db.prepare(`SELECT * FROM bills ORDER BY id DESC`).all();
  const bill_items = db.prepare(`SELECT * FROM bill_items ORDER BY id DESC`).all();
  const old_gold = db.prepare(`SELECT * FROM old_gold_ledger ORDER BY id DESC`).all();
  const orders = db.prepare(`SELECT * FROM customer_orders ORDER BY id DESC`).all();
  const estimates = db.prepare(`SELECT * FROM estimates ORDER BY id DESC`).all();
  const karigar_txns = db.prepare(`
    SELECT kt.*, k.name as karigar_name
    FROM karigar_transactions kt JOIN karigars k ON k.id = kt.karigar_id
    ORDER BY kt.id DESC
  `).all();
  const cash_book = db.prepare(`SELECT * FROM cash_book ORDER BY id DESC`).all();

  res.json({ stock, bills, bill_items, old_gold, orders, estimates, karigar_txns, cash_book });
});

module.exports = router;
