const express = require('express');
const { db } = require('../db');

const router = express.Router();

function requireAdminPin(req, res, next) {
  const pin = req.headers['x-admin-pin'] || req.body?.pin || req.query?.pin;
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'admin_pin'`).get();
  if (!row || String(pin || '') !== String(row.value)) {
    return res.status(403).json({ error: 'Invalid or missing 4-digit Admin PIN' });
  }
  next();
}

router.use(requireAdminPin);

router.get('/stock', (req, res) => {
  const { fromDate = '', toDate = '', category = 'ALL', status = 'ALL', item_code = '' } = req.query;
  const where = [];
  const params = [];

  if (fromDate) {
    where.push(`date(created_at) >= date(?)`);
    params.push(fromDate);
  }
  if (toDate) {
    where.push(`date(created_at) <= date(?)`);
    params.push(toDate);
  }
  if (category !== 'ALL') {
    where.push(`category = ?`);
    params.push(category);
  }
  if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (item_code.trim()) {
    const q = `%${item_code.trim()}%`;
    where.push(`(item_code LIKE ? OR item_name LIKE ?)`);
    params.push(q, q);
  }

  const sql = `SELECT * FROM stock_items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 1000`;
  const items = db.prepare(sql).all(...params);
  res.json({ items, total: items.length });
});

router.post('/permanent-delete', (req, res) => {
  const { ids = [] } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) {
    return res.status(400).json({ error: 'Select at least one stock item to permanently delete' });
  }

  const numericIds = ids.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
  if (!numericIds.length) return res.status(400).json({ error: 'Invalid item IDs' });

  const tx = db.transaction(() => {
    const placeholders = numericIds.map(() => '?').join(',');
    // Remove all traces from audit_scans, unlink stock_item_id on historical bills if any, and hard-delete from stock_items
    db.prepare(`DELETE FROM audit_scans WHERE stock_item_id IN (${placeholders})`).run(...numericIds);
    db.prepare(`UPDATE bill_items SET stock_item_id = NULL WHERE stock_item_id IN (${placeholders})`).run(...numericIds);
    const info = db.prepare(`DELETE FROM stock_items WHERE id IN (${placeholders})`).run(...numericIds);
    return info.changes;
  });

  const deletedCount = tx();
  res.json({ ok: true, deletedCount });
});

module.exports = router;
