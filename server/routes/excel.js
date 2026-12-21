const express = require('express');
const { db } = require('../db');
const { requireFeature } = require('../auth');
const { findTagOwner, tagTakenMessage, normalizeCode, findCategory, optionalMoney, optionalText, TAG_RE, STATUSES } = require('./stock');
const { FIELDS, planEdit, applyEdit, EditError } = require('../stockEdit');
const { resolveMetal, imitationPriceError } = require('../metal');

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

      const metal = resolveMetal(r.metal_type, r.purity, cat);
      if (metal.error) {
        skipped.push({ row: rowNum, item_code: code, reason: metal.error });
        continue;
      }
      const priceError = imitationPriceError(metal.metal, fixedPrice);
      if (priceError) {
        skipped.push({ row: rowNum, item_code: code, reason: priceError });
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
          metal.metal,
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
          metal.purity,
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

// "Update existing items": the file from "Export for editing", changed in Excel, uploaded back.
// The tag number is the key and is never changed. Each row is checked on its own:
//   - a tag that isn't in the system is reported, never created;
//   - sold and retired items can't be changed;
//   - a row whose item changed in the ERP after the export (row_version differs) is held back;
//   - bad values are rejected with the reason; the other rows still go through.
// Items left out of the file are not touched. dryRun = preview only; the save re-checks everything.
async function runExcelUpdate(rows, username, dryRun) {
  return db.tx(async t => {
    const codes = [...new Set(rows.map(r => normalizeCode(r.item_code)).filter(Boolean))];
    const found = await t.all(
      `SELECT * FROM stock_items WHERE item_code = ANY(?::text[]) ORDER BY id ${dryRun ? '' : 'FOR UPDATE'}`,
      [codes]
    );
    const byCode = new Map(found.map(r => [r.item_code, r]));
    const catCache = new Map();
    const lookupCategory = async name => {
      const key = String(name ?? '').trim().toUpperCase();
      if (!catCache.has(key)) catCache.set(key, await findCategory(t, name));
      return catCache.get(key);
    };
    const seenRow = new Map();
    const results = [];
    const counts = { changed: 0, unchanged: 0, notFound: 0, locked: 0, stale: 0, errors: 0 };

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const rowNum = r._rowNum || i + 2;
      const code = normalizeCode(r.item_code);
      const out = { row: rowNum, item_code: code || '(blank)' };
      results.push(out);

      if (!code) {
        Object.assign(out, { result: 'ERROR', reason: 'Tag number is blank' });
        counts.errors++;
        continue;
      }
      let existing = byCode.get(code);
      if (!existing) {
        const owner = await findTagOwner(t, code);
        if (owner) existing = await t.one(`SELECT * FROM stock_items WHERE id = ? ${dryRun ? '' : 'FOR UPDATE'}`, [owner.id]);
      }
      if (!existing) {
        Object.assign(out, { result: 'NOT_FOUND', reason: 'Tag is not in the system. Nothing was created.' });
        counts.notFound++;
        continue;
      }
      out.item_code = existing.item_code;
      if (seenRow.has(existing.id)) {
        Object.assign(out, { result: 'ERROR', reason: `Same tag appears twice in this file (first at row ${seenRow.get(existing.id)})` });
        counts.errors++;
        continue;
      }
      seenRow.set(existing.id, rowNum);

      if (existing.retired_at || existing.status === 'SOLD') {
        Object.assign(out, { result: 'LOCKED', reason: existing.retired_at ? 'Item is retired and can\'t be changed' : 'Item is sold and can\'t be changed' });
        counts.locked++;
        continue;
      }
      const ver = String(r.row_version ?? '').trim();
      if (!ver) {
        Object.assign(out, { result: 'STALE', reason: 'No row_version value. Use a file from "Export for editing".' });
        counts.stale++;
        continue;
      }
      if (Number(ver) !== Number(existing.row_version)) {
        Object.assign(out, { result: 'STALE', reason: 'Changed in the ERP after this file was exported. Export again and redo this row.' });
        counts.stale++;
        continue;
      }

      const patch = {};
      for (const f of Object.keys(FIELDS)) if (Object.prototype.hasOwnProperty.call(r, f)) patch[f] = r[f];
      try {
        const plan = await planEdit(existing, patch, lookupCategory);
        if (!plan.changes.length) {
          out.result = 'NO_CHANGE';
          counts.unchanged++;
          continue;
        }
        out.changes = plan.changes;
        if (!dryRun) await applyEdit(t, existing, plan, username, 'EXCEL');
        out.result = dryRun ? 'WILL_CHANGE' : 'UPDATED';
        counts.changed++;
      } catch (err) {
        if (!(err instanceof EditError)) throw err;
        Object.assign(out, { result: 'ERROR', reason: err.message });
        counts.errors++;
      }
    }
    return { dryRun, counts, rows: results };
  });
}

router.post('/update', requireFeature('EXCEL'), requireFeature('STOCK_EDIT'), async (req, res) => {
  const { rows = [], dryRun = true } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'No rows in the file' });
  if (rows.length > 20000) return res.status(400).json({ error: 'Too many rows in one upload (max 20,000)' });
  res.json(await runExcelUpdate(rows, req.user.username, dryRun !== false));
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
