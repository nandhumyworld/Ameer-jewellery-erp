const express = require('express');
const { db, todayIST } = require('../db');

const router = express.Router();

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

async function metalTally(metalWhere, dateStr) {
  // Added today = items created today that are still active.
  const added = (await db.one(
    `SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) AS wt FROM stock_items
      WHERE ${metalWhere} AND created_at::date = ?::date AND retired_at IS NULL`, [dateStr])).wt;
  const sold = (await db.one(
    `SELECT ROUND(COALESCE(SUM(bi.net_wt), 0), 3) AS wt
       FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
      WHERE ${metalWhere.replace(/metal_type/g, 'bi.metal_type')} AND b.created_at::date = ?::date`, [dateStr])).wt;
  // Retired today = taken out of stock today (items created before today that were unsold).
  const retired = (await db.one(
    `SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) AS wt FROM stock_items
      WHERE ${metalWhere} AND retired_at::date = ?::date AND created_at::date < ?::date AND status <> 'SOLD'`,
    [dateStr, dateStr])).wt;
  const current = (await db.one(
    `SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) AS wt FROM stock_items
      WHERE ${metalWhere} AND status != 'SOLD' AND retired_at IS NULL`)).wt;

  const opening = Number(Math.max(0, current - added + sold + retired).toFixed(3));
  const expected = Number((opening + added - sold - retired).toFixed(3));
  return { opening, added, sold, retired, expected };
}

async function computeDailyTally(dateStr) {
  const gold = await metalTally(`metal_type LIKE 'Gold%'`, dateStr);
  const silver = await metalTally(`metal_type = 'Silver'`, dateStr);

  const oldGoldAdded = (await db.one(
    `SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) AS wt FROM old_gold_ledger WHERE created_at::date = ?::date`, [dateStr])).wt;
  const oldGoldTotalBox = (await db.one(
    `SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) AS wt FROM old_gold_ledger WHERE status = 'IN_BOX'`)).wt;
  const oldGoldOpening = Number(Math.max(0, oldGoldTotalBox - oldGoldAdded).toFixed(3));
  const oldGoldExpected = Number((oldGoldOpening + oldGoldAdded).toFixed(3));

  const openEstimates = await db.all(
    `SELECT id, estimate_no, customer_name, customer_phone, net_total, created_at
       FROM estimates WHERE status = 'OPEN' ORDER BY id DESC`);

  const cashRows = await db.all(
    `SELECT entry_type, ROUND(COALESCE(SUM(amount), 0), 2) AS total
       FROM cash_book WHERE entry_date = ?::date GROUP BY entry_type`, [dateStr]);
  let cashOpening = 0, cashReceipts = 0, cashPayments = 0;
  for (const r of cashRows) {
    if (r.entry_type === 'OPENING') cashOpening = r.total;
    if (r.entry_type === 'RECEIPT') cashReceipts = r.total;
    if (r.entry_type === 'PAYMENT') cashPayments = r.total;
  }
  const cashExpected = Number((cashOpening + cashReceipts - cashPayments).toFixed(2));

  const todaySales = await db.one(
    `SELECT COUNT(*) AS bill_count,
            ROUND(COALESCE(SUM(total_amount), 0), 2) AS total_billed,
            ROUND(COALESCE(SUM(pay_cash), 0), 2) AS cash_sales,
            ROUND(COALESCE(SUM(pay_upi), 0), 2) AS upi_sales,
            ROUND(COALESCE(SUM(pay_card), 0), 2) AS card_sales
       FROM bills WHERE created_at::date = ?::date`, [dateStr]);

  const existingClosing = await db.one(`SELECT * FROM daily_closings WHERE closing_date = ?::date`, [dateStr]);

  return {
    date: dateStr,
    gold,
    silver,
    oldGold: { opening: oldGoldOpening, added: oldGoldAdded, expected: oldGoldExpected },
    cash: { opening: cashOpening, receipts: cashReceipts, payments: cashPayments, expected: cashExpected },
    todaySales,
    openEstimates,
    existingClosing
  };
}

router.get('/summary', async (req, res) => {
  const dateStr = isDate(req.query.date) ? req.query.date : todayIST();
  res.json(await computeDailyTally(dateStr));
});

router.get('/backups', async (req, res) => {
  const history = await db.all(`SELECT * FROM daily_closings ORDER BY closing_date DESC LIMIT 30`);
  // Database backups are taken by the server (Coolify scheduled PostgreSQL backups), not by the app.
  res.json({ files: [], history, backupsDir: 'Server database backups (Coolify)' });
});

router.post('/close-day', async (req, res) => {
  const { date, gold_actual, silver_actual, old_gold_actual, cash_actual, notes = '' } = req.body || {};
  const dateStr = isDate(date) ? date : todayIST();
  const tally = await computeDailyTally(dateStr);

  const num = (v, d) => (v !== undefined && v !== null && v !== '' ? Number(v) : d);
  const gAct = num(gold_actual, tally.gold.expected);
  const sAct = num(silver_actual, tally.silver.expected);
  const ogAct = num(old_gold_actual, tally.oldGold.expected);
  const cAct = num(cash_actual, tally.cash.expected);
  const cVar = Number((cAct - tally.cash.expected).toFixed(2));
  const backupNote = 'Server database backup (Coolify schedule)';

  const closing = await db.one(
    `INSERT INTO daily_closings (
       closing_date,
       gold_opening, gold_added, gold_sold, gold_expected, gold_actual,
       silver_opening, silver_added, silver_sold, silver_expected, silver_actual,
       old_gold_opening, old_gold_added, old_gold_expected, old_gold_actual,
       cash_expected, cash_actual, cash_variance, unbilled_estimates_count, backup_file, notes, closed_by
     ) VALUES (?::date, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (closing_date) DO UPDATE SET
       gold_opening = EXCLUDED.gold_opening, gold_added = EXCLUDED.gold_added, gold_sold = EXCLUDED.gold_sold,
       gold_expected = EXCLUDED.gold_expected, gold_actual = EXCLUDED.gold_actual,
       silver_opening = EXCLUDED.silver_opening, silver_added = EXCLUDED.silver_added, silver_sold = EXCLUDED.silver_sold,
       silver_expected = EXCLUDED.silver_expected, silver_actual = EXCLUDED.silver_actual,
       old_gold_opening = EXCLUDED.old_gold_opening, old_gold_added = EXCLUDED.old_gold_added,
       old_gold_expected = EXCLUDED.old_gold_expected, old_gold_actual = EXCLUDED.old_gold_actual,
       cash_expected = EXCLUDED.cash_expected, cash_actual = EXCLUDED.cash_actual, cash_variance = EXCLUDED.cash_variance,
       unbilled_estimates_count = EXCLUDED.unbilled_estimates_count,
       backup_file = EXCLUDED.backup_file, notes = EXCLUDED.notes, closed_by = EXCLUDED.closed_by, closed_at = now()
     RETURNING *`,
    [
      dateStr,
      tally.gold.opening, tally.gold.added, tally.gold.sold, tally.gold.expected, gAct,
      tally.silver.opening, tally.silver.added, tally.silver.sold, tally.silver.expected, sAct,
      tally.oldGold.opening, tally.oldGold.added, tally.oldGold.expected, ogAct,
      tally.cash.expected, cAct, cVar, tally.openEstimates.length, backupNote, String(notes), req.user.username
    ]
  );

  res.json({ ok: true, closing, backupFileName: backupNote, backupFullPath: '' });
});

module.exports = router;
