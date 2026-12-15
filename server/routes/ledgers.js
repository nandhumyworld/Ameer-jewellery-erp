const express = require('express');
const { db, todayIST } = require('../db');

const router = express.Router();
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

// --- KARIGAR / GOLDSMITH LEDGER ---
router.get('/karigars', async (req, res) => {
  const karigars = await db.all(`SELECT * FROM karigars ORDER BY name`);
  const txns = await db.all(`SELECT * FROM karigar_transactions ORDER BY id DESC`);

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

router.post('/karigars', async (req, res) => {
  const { name, phone = '', specialty = '' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Karigar name is required' });
  const exists = await db.one(`SELECT id FROM karigars WHERE name = ?`, [String(name).trim()]);
  if (exists) return res.status(409).json({ error: `Karigar "${String(name).trim()}" already exists` });
  const created = await db.one(
    `INSERT INTO karigars (name, phone, specialty) VALUES (?, ?, ?) RETURNING *`,
    [String(name).trim(), String(phone).trim(), String(specialty).trim()]
  );
  res.status(201).json(created);
});

router.post('/karigars/:id/transactions', async (req, res) => {
  const karigarId = parseInt(req.params.id, 10);
  const { txn_type, metal_type = 'Gold', description, gross_wt = 0, touch_percent = 100, making_amount = 0 } = req.body || {};
  if (!['ISSUE_GOLD', 'RECEIVE_JEWELLERY', 'MAKING_PAID'].includes(txn_type)) {
    return res.status(400).json({ error: 'Invalid transaction type' });
  }
  const k = await db.one(`SELECT name FROM karigars WHERE id = ?`, [karigarId]);
  if (!k) return res.status(404).json({ error: 'Karigar not found' });

  const gWt = Number(parseFloat(gross_wt) || 0);
  const touch = Number(parseFloat(touch_percent) || 100);
  const pureWt = txn_type === 'MAKING_PAID' ? 0 : Number(((gWt * touch) / 100).toFixed(3));
  const making = Number(parseFloat(making_amount) || 0);

  const txn = await db.tx(async t => {
    const created = await t.one(
      `INSERT INTO karigar_transactions (karigar_id, txn_type, metal_type, description, gross_wt, touch_percent, pure_wt, making_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [karigarId, txn_type, metal_type, String(description || txn_type).trim(), gWt, touch, pureWt, making]
    );
    if (txn_type === 'MAKING_PAID' && making > 0) {
      await t.run(
        `INSERT INTO cash_book (entry_type, category, description, amount, ref_no, created_by)
         VALUES ('PAYMENT', 'Karigar Making', ?, ?, ?, ?)`,
        [`Making Paid to ${k.name}`, making, `KAR-${karigarId}`, req.user.username]
      );
    }
    return created;
  });

  res.status(201).json(txn);
});

// --- OLD GOLD MELTING STOCK ---
router.get('/old-gold', async (req, res) => {
  const rows = await db.all(`SELECT * FROM old_gold_ledger ORDER BY id DESC LIMIT 300`);
  const totals = await db.one(`
    SELECT
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN net_wt ELSE 0 END), 0), 3) AS in_box_net_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN pure_wt ELSE 0 END), 0), 3) AS in_box_pure_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'IN_BOX' THEN exchange_value ELSE 0 END), 0), 2) AS in_box_value
    FROM old_gold_ledger
  `);
  res.json({ rows, totals });
});

router.patch('/old-gold/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body || {};
  if (!['IN_BOX', 'SENT_FOR_MELT', 'MELTED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const row = await db.one(`UPDATE old_gold_ledger SET status = ? WHERE id = ? RETURNING *`, [status, id]);
  if (!row) return res.status(404).json({ error: 'Entry not found' });
  res.json(row);
});

// --- DAILY CASH BOOK ---
router.get('/cash-book', async (req, res) => {
  const dateStr = isDate(req.query.date) ? req.query.date : todayIST();
  const entries = await db.all(`SELECT * FROM cash_book WHERE entry_date = ?::date ORDER BY id DESC`, [dateStr]);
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

router.post('/cash-book', async (req, res) => {
  const { entry_type = 'PAYMENT', category = 'Shop Expense', description, amount, ref_no = '', entry_date } = req.body || {};
  if (!['OPENING', 'RECEIPT', 'PAYMENT'].includes(entry_type)) {
    return res.status(400).json({ error: 'Invalid entry_type' });
  }
  const amt = Number(parseFloat(amount) || 0);
  if (!description || amt <= 0) {
    return res.status(400).json({ error: 'Description and positive amount are required' });
  }
  const d = isDate(entry_date) ? entry_date : todayIST();
  const created = await db.one(
    `INSERT INTO cash_book (entry_type, category, description, amount, ref_no, entry_date, created_by)
     VALUES (?, ?, ?, ?, ?, ?::date, ?) RETURNING *`,
    [entry_type, category, String(description).trim(), amt, String(ref_no).trim(), d, req.user.username]
  );
  res.status(201).json(created);
});

module.exports = router;
