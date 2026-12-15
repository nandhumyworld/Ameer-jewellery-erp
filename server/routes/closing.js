const express = require('express');
const path = require('path');
const fs = require('fs');
const { db, backupsDir } = require('../db');

const router = express.Router();

function computeDailyTally(dateStr) {
  // Gold Added today & Sold today
  const goldAdded = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM stock_items WHERE metal_type LIKE 'Gold%' AND date(created_at) = date(?)
  `).get(dateStr).wt;

  const goldSold = db.prepare(`
    SELECT ROUND(COALESCE(SUM(bi.net_wt), 0), 3) as wt
    FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
    WHERE bi.metal_type LIKE 'Gold%' AND date(b.created_at) = date(?)
  `).get(dateStr).wt;

  const goldCurrent = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM stock_items WHERE metal_type LIKE 'Gold%' AND status != 'SOLD'
  `).get().wt;
  const goldOpening = Number(Math.max(0, goldCurrent - goldAdded + goldSold).toFixed(3));
  const goldExpected = Number((goldOpening + goldAdded - goldSold).toFixed(3));

  // Silver Added today & Sold today
  const silverAdded = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM stock_items WHERE metal_type = 'Silver' AND date(created_at) = date(?)
  `).get(dateStr).wt;

  const silverSold = db.prepare(`
    SELECT ROUND(COALESCE(SUM(bi.net_wt), 0), 3) as wt
    FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
    WHERE bi.metal_type = 'Silver' AND date(b.created_at) = date(?)
  `).get(dateStr).wt;

  const silverCurrent = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM stock_items WHERE metal_type = 'Silver' AND status != 'SOLD'
  `).get().wt;
  const silverOpening = Number(Math.max(0, silverCurrent - silverAdded + silverSold).toFixed(3));
  const silverExpected = Number((silverOpening + silverAdded - silverSold).toFixed(3));

  // Old Gold Box
  const oldGoldAdded = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM old_gold_ledger WHERE date(created_at) = date(?)
  `).get(dateStr).wt;
  const oldGoldTotalBox = db.prepare(`
    SELECT ROUND(COALESCE(SUM(net_wt), 0), 3) as wt
    FROM old_gold_ledger WHERE status = 'IN_BOX'
  `).get().wt;
  const oldGoldOpening = Number(Math.max(0, oldGoldTotalBox - oldGoldAdded).toFixed(3));
  const oldGoldExpected = Number((oldGoldOpening + oldGoldAdded).toFixed(3));

  // Unbilled Estimate Slips today (or all OPEN estimates)
  const openEstimates = db.prepare(`
    SELECT id, estimate_no, customer_name, customer_phone, net_total, created_at
    FROM estimates WHERE status = 'OPEN' ORDER BY id DESC
  `).all();

  // Cash Drawer tally
  const cashRows = db.prepare(`
    SELECT entry_type, ROUND(COALESCE(SUM(amount), 0), 2) as total
    FROM cash_book WHERE date(entry_date) = date(?)
    GROUP BY entry_type
  `).all(dateStr);

  let cashOpening = 0, cashReceipts = 0, cashPayments = 0;
  for (const r of cashRows) {
    if (r.entry_type === 'OPENING') cashOpening = r.total;
    if (r.entry_type === 'RECEIPT') cashReceipts = r.total;
    if (r.entry_type === 'PAYMENT') cashPayments = r.total;
  }
  const cashExpected = Number((cashOpening + cashReceipts - cashPayments).toFixed(2));

  // Today's sales summary
  const todaySales = db.prepare(`
    SELECT COUNT(*) as bill_count,
           ROUND(COALESCE(SUM(total_amount), 0), 2) as total_billed,
           ROUND(COALESCE(SUM(pay_cash), 0), 2) as cash_sales,
           ROUND(COALESCE(SUM(pay_upi), 0), 2) as upi_sales,
           ROUND(COALESCE(SUM(pay_card), 0), 2) as card_sales
    FROM bills WHERE date(created_at) = date(?)
  `).get(dateStr);

  const existingClosing = db.prepare(`SELECT * FROM daily_closings WHERE closing_date = ?`).get(dateStr);

  return {
    date: dateStr,
    gold: { opening: goldOpening, added: goldAdded, sold: goldSold, expected: goldExpected },
    silver: { opening: silverOpening, added: silverAdded, sold: silverSold, expected: silverExpected },
    oldGold: { opening: oldGoldOpening, added: oldGoldAdded, expected: oldGoldExpected },
    cash: { opening: cashOpening, receipts: cashReceipts, payments: cashPayments, expected: cashExpected },
    todaySales,
    openEstimates,
    existingClosing
  };
}

router.get('/summary', (req, res) => {
  const dateStr = req.query.date || new Date().toISOString().slice(0, 10);
  res.json(computeDailyTally(dateStr));
});

router.get('/backups', (req, res) => {
  const files = fs.existsSync(backupsDir)
    ? fs.readdirSync(backupsDir)
        .filter(f => f.endsWith('.db'))
        .map(f => {
          const stat = fs.statSync(path.join(backupsDir, f));
          return { name: f, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];
  const history = db.prepare(`SELECT * FROM daily_closings ORDER BY closing_date DESC LIMIT 30`).all();
  res.json({ files, history, backupsDir });
});

router.post('/close-day', async (req, res) => {
  try {
    const {
      date = new Date().toISOString().slice(0, 10),
      gold_actual,
      silver_actual,
      old_gold_actual,
      cash_actual,
      notes = ''
    } = req.body || {};

    const tally = computeDailyTally(date);
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupFileName = `aurum_jewel_pos_${ts}.db`;
    const backupFullPath = path.join(backupsDir, backupFileName);

    // Safe consistent SQLite hot backup API
    await db.backup(backupFullPath);

    const gAct = gold_actual !== undefined ? Number(gold_actual) : tally.gold.expected;
    const sAct = silver_actual !== undefined ? Number(silver_actual) : tally.silver.expected;
    const ogAct = old_gold_actual !== undefined ? Number(old_gold_actual) : tally.oldGold.expected;
    const cAct = cash_actual !== undefined ? Number(cash_actual) : tally.cash.expected;
    const cVar = Number((cAct - tally.cash.expected).toFixed(2));

    db.prepare(`
      INSERT INTO daily_closings (
        closing_date,
        gold_opening, gold_added, gold_sold, gold_expected, gold_actual,
        silver_opening, silver_added, silver_sold, silver_expected, silver_actual,
        old_gold_opening, old_gold_added, old_gold_expected, old_gold_actual,
        cash_expected, cash_actual, cash_variance, unbilled_estimates_count, backup_file, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(closing_date) DO UPDATE SET
        gold_opening = excluded.gold_opening, gold_added = excluded.gold_added, gold_sold = excluded.gold_sold,
        gold_expected = excluded.gold_expected, gold_actual = excluded.gold_actual,
        silver_opening = excluded.silver_opening, silver_added = excluded.silver_added, silver_sold = excluded.silver_sold,
        silver_expected = excluded.silver_expected, silver_actual = excluded.silver_actual,
        old_gold_opening = excluded.old_gold_opening, old_gold_added = excluded.old_gold_added,
        old_gold_expected = excluded.old_gold_expected, old_gold_actual = excluded.old_gold_actual,
        cash_expected = excluded.cash_expected, cash_actual = excluded.cash_actual, cash_variance = excluded.cash_variance,
        unbilled_estimates_count = excluded.unbilled_estimates_count,
        backup_file = excluded.backup_file, notes = excluded.notes, closed_at = datetime('now', 'localtime')
    `).run(
      date,
      tally.gold.opening, tally.gold.added, tally.gold.sold, tally.gold.expected, gAct,
      tally.silver.opening, tally.silver.added, tally.silver.sold, tally.silver.expected, sAct,
      tally.oldGold.opening, tally.oldGold.added, tally.oldGold.expected, ogAct,
      tally.cash.expected, cAct, cVar, tally.openEstimates.length, backupFileName, notes
    );

    const closing = db.prepare(`SELECT * FROM daily_closings WHERE closing_date = ?`).get(date);
    res.json({ ok: true, closing, backupFileName, backupFullPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
