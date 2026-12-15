const express = require('express');
const { db } = require('../db');

const router = express.Router();

// --- KARIGAR / GOLDSMITH LEDGER ---
router.get('/karigars', (req, res) => {
  const karigars = db.prepare(`SELECT * FROM karigars ORDER BY name`).all();
  const txns = db.prepare(`SELECT * FROM karigar_transactions ORDER BY id DESC`).all();

  const summary = karigars.map(k => {
    const kTxns = txns.filter(t => t.karigar_id === k.id);
    let pureIssued = 0;
    let pureReceived = 0;
    let makingEarned = 0;
    let makingPaid = 0;
    for (const t of kTxns) {
      if (t.txn_type === 'ISSUE_GOLD') pureIssued += t.pure_wt;
      if (t.txn_type === 'RECEIVE_JEWELLERY') {
        pureReceived += t.pure_wt;
        makingEarned += t.making_amount;
      }
      if (t.txn_type === 'MAKING_PAID') makingPaid += t.making_amount;
    }
    return {
      ...k,
      pureIssued: Number(pureIssued.toFixed(3)),
      pureReceived: Number(pureReceived.toFixed(3)),
      pendingPureWt: Number((pureIssued - pureReceived).toFixed(3)),
      makingPending: Number((makingEarned - makingPaid).toFixed(2)),
      transactions: kTxns
    };
  });

  res.json(summary);
});

router.post('/karigars', (req, res) => {
  const { name, phone = '', specialty = '' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Karigar name is required' });
  try {
    const info = db.prepare(`INSERT INTO karigars (name, phone, specialty) VALUES (?, ?, ?)`).run(
      String(name).trim(),
      String(phone).trim(),
      String(specialty).trim()
    );
    res.status(201).json(db.prepare(`SELECT * FROM karigars WHERE id = ?`).get(info.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/karigars/:id/transactions', (req, res) => {
  const karigarId = parseInt(req.params.id, 10);
  const { txn_type, metal_type = 'Gold', description, gross_wt = 0, touch_percent = 100, making_amount = 0 } = req.body || {};
  if (!['ISSUE_GOLD', 'RECEIVE_JEWELLERY', 'MAKING_PAID'].includes(txn_type)) {
    return res.status(400).json({ error: 'Invalid transaction type' });
  }
  const gWt = Number(parseFloat(gross_wt) || 0);
  const touch = Number(parseFloat(touch_percent) || 100);
  const pureWt = txn_type === 'MAKING_PAID' ? 0 : Number(((gWt * touch) / 100).toFixed(3));
  const making = Number(parseFloat(making_amount) || 0);

  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO karigar_transactions (karigar_id, txn_type, metal_type, description, gross_wt, touch_percent, pure_wt, making_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(karigarId, txn_type, metal_type, String(description || txn_type).trim(), gWt, touch, pureWt, making);

    if (txn_type === 'MAKING_PAID' && making > 0) {
      const k = db.prepare(`SELECT name FROM karigars WHERE id = ?`).get(karigarId);
      db.prepare(`
        INSERT INTO cash_book (entry_type, category, description, amount, ref_no)
        VALUES ('PAYMENT', 'Karigar Making', ?, ?, ?)
      `).run(`Making Paid to ${k?.name || 'Karigar'}`, making, `KAR-${karigarId}`);
    }

    return db.prepare(`SELECT * FROM karigar_transactions WHERE id = ?`).get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

// --- OLD GOLD MELTING STOCK ---
router.get('/old-gold', (req, res) => {
  const rows = db.prepare(`SELECT * FROM old_gold_ledger ORDER BY id DESC LIMIT 300`).all();
  const totals = db.prepare(`
    SELECT
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN net_wt ELSE 0 END), 0), 3) as in_box_net_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN pure_wt ELSE 0 END), 0), 3) as in_box_pure_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN exchange_value ELSE 0 END), 0), 2) as in_box_value
    FROM old_gold_ledger
  `).get();
  res.json({ rows, totals });
});

router.patch('/old-gold/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body || {};
  if (!['IN_BOX', 'SENT_FOR_MELT', 'MELTED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  db.prepare(`UPDATE old_gold_ledger SET status = ? WHERE id = ?`).run(status, id);
  res.json(db.prepare(`SELECT * FROM old_gold_ledger WHERE id = ?`).get(id));
});

// --- DAILY CASH BOOK ---
router.get('/cash-book', (req, res) => {
  const dateStr = req.query.date || new Date().toISOString().slice(0, 10);
  const entries = db.prepare(`SELECT * FROM cash_book WHERE date(entry_date) = date(?) ORDER BY id DESC`).all(dateStr);
  let opening = 0, receipts = 0, payments = 0;
  for (const e of entries) {
    if (e.entry_type === 'OPENING') opening += e.amount;
    if (e.entry_type === 'RECEIPT') receipts += e.amount;
    if (e.entry_type === 'PAYMENT') payments += e.amount;
  }
  res.json({
    date: dateStr,
    entries,
    opening: Number(opening.toFixed(2)),
    receipts: Number(receipts.toFixed(2)),
    payments: Number(payments.toFixed(2)),
    closing: Number((opening + receipts - payments).toFixed(2))
  });
});

router.post('/cash-book', (req, res) => {
  const { entry_type = 'PAYMENT', category = 'Shop Expense', description, amount, ref_no = '', entry_date } = req.body || {};
  if (!['OPENING', 'RECEIPT', 'PAYMENT'].includes(entry_type)) {
    return res.status(400).json({ error: 'Invalid entry_type' });
  }
  const amt = Number(parseFloat(amount) || 0);
  if (!description || amt <= 0) {
    return res.status(400).json({ error: 'Description and positive amount are required' });
  }
  const d = entry_date || new Date().toISOString().slice(0, 10);
  const info = db.prepare(`
    INSERT INTO cash_book (entry_type, category, description, amount, ref_no, entry_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(entry_type, category, String(description).trim(), amt, String(ref_no).trim(), d);
  res.status(201).json(db.prepare(`SELECT * FROM cash_book WHERE id = ?`).get(info.lastInsertRowid));
});

module.exports = router;
