const express = require('express');
const { db } = require('../db');
const { requireFeature } = require('../auth');
const { findTagOwner, tagTakenMessage, normalizeCode, findCategory, optionalMoney, optionalText, TAG_RE, STATUSES } = require('./stock');

const router = express.Router();

// added_on: YYYY-MM-DD (or a full timestamp) -> stored as that day, noon IST.
function parseAddedOn(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : `${m[1]}-${m[2]}-${m[3]} 12:00:00+05:30`;
}

// Import stock rows with their EXISTING tag numbers (e.g. from the client's old tagging app).
// Every tag that already exists - active or retired, in any spelling - is skipped and reported.
// Purity, price and weight are stored exactly as given (no clean-up rules yet).
router.post('/import', requireFeature('EXCEL'), async (req, res) => {
  const { rows = [] } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'No rows provided for import' });
  }
  if (rows.length > 20000) return res.status(400).json({ error: 'Too many rows in one import (max 20,000)' });

  const result = await db.tx(async t => {
    let inserted = 0;
    const skipped = [];
    const seenInFile = new Map();
    const seenBarcode = new Map();
    const catCache = new Map();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNum = r._rowNum || i + 1;
      const code = normalizeCode(r.item_code);
      const name = String(r.item_name || '').trim();
      const gross = Number(parseFloat(r.gross_wt) || 0);
      const stone = Number(parseFloat(r.stone_wt) || 0);
      const net = Number(Math.max(0, gross - stone).toFixed(3));
      const fixedPrice = optionalMoney(r.fixed_price);
      const barcode = optionalText(r.legacy_barcode);

      if (!code || !name || (gross <= 0 && fixedPrice === null)) {
        skipped.push({ row: rowNum, item_code: code || 'N/A', reason: 'Missing tag number, name, or gross weight (weight may be blank only with a fixed price)' });
        continue;
      }
      if (!/^[A-Z0-9][A-Z0-9/_-]{0,39}$/.test(code)) {
        skipped.push({ row: rowNum, item_code: code, reason: 'Tag number may only contain letters, numbers, - / _' });
        continue;
      }
      if (seenInFile.has(code)) {
        skipped.push({ row: rowNum, item_code: code, reason: `Same tag appears twice in this file (first at row ${seenInFile.get(code)})` });
        continue;
      }
      seenInFile.set(code, rowNum);

      const owner = await findTagOwner(t, code);
      if (owner) {
        skipped.push({ row: rowNum, item_code: code, reason: tagTakenMessage(code, owner) });
        continue;
      }

      const catKey = String(r.category || '').trim().toUpperCase();
      if (!catCache.has(catKey)) catCache.set(catKey, await findCategory(t, r.category));
      const cat = catCache.get(catKey);
      if (!cat) {
        skipped.push({ row: rowNum, item_code: code, reason: `Unknown category "${String(r.category || '').trim()}" - add it under Categories first` });
        continue;
      }

      const status = String(r.status || 'AVAILABLE').trim().toUpperCase();
      if (!STATUSES.includes(status)) {
        skipped.push({ row: rowNum, item_code: code, reason: `Unknown status "${r.status}"` });
        continue;
      }

      if (barcode) {
        if (seenBarcode.has(barcode)) {
          skipped.push({ row: rowNum, item_code: code, reason: `Legacy barcode ${barcode} appears twice in this file (first at row ${seenBarcode.get(barcode)})` });
          continue;
        }
        seenBarcode.set(barcode, rowNum);
        const bOwner = await t.one(`SELECT item_code FROM stock_items WHERE legacy_barcode = ?`, [barcode]);
        if (bOwner) {
          skipped.push({ row: rowNum, item_code: code, reason: `Legacy barcode ${barcode} already belongs to ${bOwner.item_code}` });
          continue;
        }
      }

      const addedOn = parseAddedOn(r.added_on);
      const created = await t.one(
        `INSERT INTO stock_items (
           item_code, stock_type, metal_type, category, category_prefix, item_name,
           gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
           huid, tray_location, status, created_by,
           purity, fixed_price, legacy_barcode, legacy_id, created_at, sold_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                   COALESCE(?::timestamptz, now()),
                   CASE WHEN ? = 'SOLD' THEN COALESCE(?::timestamptz, now()) END)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          code,
          String(r.stock_type || 'RETAIL').toUpperCase() === 'BULK' ? 'BULK' : 'RETAIL',
          String(r.metal_type || '').trim() || cat.metal_type,
          cat.name,
          (code.match(TAG_RE) || [])[1] || cat.prefix,
          name,
          Number(gross.toFixed(3)),
          Number(stone.toFixed(3)),
          net,
          Math.max(1, parseInt(r.quantity, 10) || 1),
          Number(parseFloat(r.va_percent) || 0),
          Number(parseFloat(r.making_charge) || 0),
          String(r.huid || '').trim().toUpperCase(),
          String(r.tray_location || 'TRAY-A1').trim().toUpperCase(),
          status,
          `import:${req.user.username}`,
          String(r.purity ?? '').trim(),
          fixedPrice,
          barcode,
          optionalText(r.legacy_id),
          addedOn,
          status,
          addedOn
        ]
      );
      if (created) inserted++;
      else skipped.push({ row: rowNum, item_code: code, reason: 'Tag number already exists' });
    }
    return { inserted, skippedCount: skipped.length, skipped };
  });

  res.json(result);
});

// Exports are used by the Excel page and by Night Closing (Excel backup download).
router.get('/export-data', requireFeature('EXCEL', 'CLOSING'), async (req, res) => {
  const { type = 'full' } = req.query;

  if (type === 'stock') {
    return res.json({ stock: await db.all(`SELECT * FROM stock_items WHERE retired_at IS NULL ORDER BY id DESC`) });
  }

  if (type === 'gstr1' || type === 'sales') {
    const bills = await db.all(`SELECT * FROM bills ORDER BY id DESC`);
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

  // Full multi-sheet backup (includes retired items, marked by retired_at)
  const [stock, bills, bill_items, old_gold, orders, estimates, karigar_txns, cash_book] = await Promise.all([
    db.all(`SELECT * FROM stock_items ORDER BY id DESC`),
    db.all(`SELECT * FROM bills ORDER BY id DESC`),
    db.all(`SELECT * FROM bill_items ORDER BY id DESC`),
    db.all(`SELECT * FROM old_gold_ledger ORDER BY id DESC`),
    db.all(`SELECT * FROM customer_orders ORDER BY id DESC`),
    db.all(`SELECT id, estimate_no, customer_name, customer_phone, items_json::text AS items_json, subtotal, old_gold_total, net_total, status, converted_bill_no, created_at FROM estimates ORDER BY id DESC`),
    db.all(`SELECT kt.*, k.name AS karigar_name FROM karigar_transactions kt JOIN karigars k ON k.id = kt.karigar_id ORDER BY kt.id DESC`),
    db.all(`SELECT * FROM cash_book ORDER BY id DESC`)
  ]);

  res.json({ stock, bills, bill_items, old_gold, orders, estimates, karigar_txns, cash_book });
});

module.exports = router;
