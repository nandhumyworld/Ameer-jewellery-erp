// Retire / restore stock items. Mounted behind requireFeature('RETIRE').
// Items are NEVER deleted: the database blocks it. Retired tags can never be reused.
const express = require('express');
const { db } = require('../db');
const { requireAdminPin, requireRole } = require('../auth');

const router = express.Router();

router.use(requireAdminPin());

const parseIds = ids => (Array.isArray(ids) ? ids.map(n => parseInt(n, 10)).filter(n => Number.isInteger(n) && n > 0) : []);

// One item by its tag, however it is written (P50 = P050), active or retired: the scan box.
router.get('/stock/by-tag/:code', async (req, res) => {
  const { findTagOwner, normalizeCode } = require('./stock');
  const code = normalizeCode(req.params.code);
  const owner = code ? await findTagOwner(db, code) : null;
  if (!owner) return res.status(404).json({ error: `Tag "${code}" not found` });
  res.json(await db.one(`SELECT * FROM stock_items WHERE id = ?`, [owner.id]));
});

router.get('/stock', async (req, res) => {
  const { fromDate = '', toDate = '', category = 'ALL', status = 'ALL', item_code = '', retired = 'ACTIVE', metal = 'ALL', tray = 'ALL' } = req.query;
  const where = [];
  const params = [];

  if (retired === 'RETIRED') where.push(`retired_at IS NOT NULL`);
  else if (retired !== 'ALL') where.push(`retired_at IS NULL`);

  if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    where.push(`created_at::date >= ?::date`);
    params.push(fromDate);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    where.push(`created_at::date <= ?::date`);
    params.push(toDate);
  }
  if (metal === 'Gold') {
    where.push(`metal_type LIKE 'Gold%'`); // older rows may still say "Gold 916"
  } else if (['Silver', 'Imitation'].includes(metal)) {
    where.push(`metal_type = ?`);
    params.push(metal);
  }
  if (category !== 'ALL') {
    where.push(`category = ?`);
    params.push(category);
  }
  if (tray !== 'ALL') {
    where.push(`tray_location = ?`);
    params.push(tray);
  }
  if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (String(item_code).trim()) {
    const q = `%${String(item_code).trim()}%`;
    where.push(`(item_code ILIKE ? OR item_name ILIKE ?)`);
    params.push(q, q);
  }

  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const items = await db.all(`SELECT * FROM stock_items ${whereSql} ORDER BY id DESC LIMIT 1000`, params);
  const { n } = await db.one(`SELECT count(*)::int AS n FROM stock_items ${whereSql}`, params);
  res.json({ items, total: n });
});

router.post('/retire', async (req, res) => {
  const ids = parseIds(req.body?.ids);
  const reason = String(req.body?.reason || '').trim();
  if (!ids.length) return res.status(400).json({ error: 'Select at least one stock item to retire' });
  if (reason.length < 3) return res.status(400).json({ error: 'Enter a reason for retiring (at least 3 characters)' });

  const retired = await db.tx(async t => {
    const rows = await t.all(
      `UPDATE stock_items SET retired_at = now(), retired_by = ?, retired_reason = ?
        WHERE id = ANY(?::bigint[]) AND retired_at IS NULL
        RETURNING id, item_code`,
      [req.user.username, reason, ids]
    );
    for (const r of rows) {
      await t.run(
        `INSERT INTO stock_retire_log (stock_item_id, item_code, action, reason, done_by) VALUES (?, ?, 'RETIRE', ?, ?)`,
        [r.id, r.item_code, reason, req.user.username]
      );
    }
    return rows;
  });
  res.json({ ok: true, retiredCount: retired.length, codes: retired.map(r => r.item_code) });
});

// Only an ADMIN (plus the PIN) can bring a retired item back. The tag returns to the SAME item.
router.post('/restore', requireRole('ADMIN'), async (req, res) => {
  const ids = parseIds(req.body?.ids);
  const reason = String(req.body?.reason || '').trim();
  if (!ids.length) return res.status(400).json({ error: 'Select at least one retired item to restore' });
  if (reason.length < 3) return res.status(400).json({ error: 'Enter a reason for restoring (at least 3 characters)' });

  const restored = await db.tx(async t => {
    const rows = await t.all(
      `UPDATE stock_items SET retired_at = NULL, retired_by = NULL, retired_reason = NULL
        WHERE id = ANY(?::bigint[]) AND retired_at IS NOT NULL
        RETURNING id, item_code`,
      [ids]
    );
    for (const r of rows) {
      await t.run(
        `INSERT INTO stock_retire_log (stock_item_id, item_code, action, reason, done_by) VALUES (?, ?, 'RESTORE', ?, ?)`,
        [r.id, r.item_code, reason, req.user.username]
      );
    }
    return rows;
  });
  res.json({ ok: true, restoredCount: restored.length, codes: restored.map(r => r.item_code) });
});

router.get('/retire-log', async (req, res) => {
  const itemId = parseInt(req.query.item_id, 10);
  const rows = Number.isInteger(itemId)
    ? await db.all(`SELECT * FROM stock_retire_log WHERE stock_item_id = ? ORDER BY id DESC`, [itemId])
    : await db.all(`SELECT * FROM stock_retire_log ORDER BY id DESC LIMIT 300`);
  res.json(rows);
});

// The old hard-delete is gone for good.
router.post('/permanent-delete', (req, res) => {
  res.status(410).json({ error: 'Permanent delete has been removed. Stock items can only be retired.' });
});

module.exports = router;
