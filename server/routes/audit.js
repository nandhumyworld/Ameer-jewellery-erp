const express = require('express');
const { db } = require('../db');

const router = express.Router();

// Connected SSE clients for real-time multi-staff audit sync
const sseClients = new Set();

function broadcastAudit(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

router.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // don't let the reverse proxy buffer events
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: Date.now() })}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

router.get('/sessions', async (req, res) => {
  res.json(await db.all(`SELECT * FROM audit_sessions ORDER BY id DESC LIMIT 30`));
});

router.post('/sessions', async (req, res) => {
  const { title = 'Tray Stock Audit', tray_filter = 'ALL', category_filter = 'ALL' } = req.body || {};
  const session = await db.one(
    `INSERT INTO audit_sessions (title, tray_filter, category_filter, status) VALUES (?, ?, ?, 'ACTIVE') RETURNING *`,
    [String(title).trim(), tray_filter, category_filter]
  );
  broadcastAudit('session_created', session);
  res.status(201).json(session);
});

router.post('/sessions/:id/complete', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const session = await db.one(
    `UPDATE audit_sessions SET status = 'COMPLETED', completed_at = now() WHERE id = ? RETURNING *`,
    [id]
  );
  if (!session) return res.status(404).json({ error: 'Audit session not found' });
  broadcastAudit('session_completed', session);
  res.json(session);
});

router.get('/sessions/:id/summary', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const session = await db.one(`SELECT * FROM audit_sessions WHERE id = ?`, [id]);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });

  const trayFilter = req.query.tray || session.tray_filter || 'ALL';
  const catFilter = req.query.category || session.category_filter || 'ALL';

  const where = [`status != 'SOLD'`, `retired_at IS NULL`];
  const params = [];
  if (trayFilter !== 'ALL') {
    where.push(`tray_location = ?`);
    params.push(trayFilter);
  }
  if (catFilter !== 'ALL') {
    where.push(`category = ?`);
    params.push(catFilter);
  }

  const expectedItems = await db.all(`SELECT * FROM stock_items WHERE ${where.join(' AND ')} ORDER BY tray_location, item_code`, params);
  const scans = await db.all(`SELECT * FROM audit_scans WHERE session_id = ? ORDER BY id DESC`, [id]);
  const scanMap = new Map(scans.map(s => [s.stock_item_id, s]));

  const scanned = [];
  const missing = [];
  const trayStats = {};

  for (const item of expectedItems) {
    const t = item.tray_location || 'UNASSIGNED';
    if (!trayStats[t]) trayStats[t] = { tray: t, total: 0, scanned: 0, missing: 0 };
    trayStats[t].total += 1;

    const scanRecord = scanMap.get(item.id);
    if (scanRecord) {
      trayStats[t].scanned += 1;
      scanned.push({ ...item, scan: scanRecord });
    } else {
      trayStats[t].missing += 1;
      missing.push(item);
    }
  }

  const staffCounts = {};
  for (const s of scans) staffCounts[s.scanned_by] = (staffCounts[s.scanned_by] || 0) + 1;

  res.json({
    session,
    totalExpected: expectedItems.length,
    totalScanned: scanned.length,
    totalMissing: missing.length,
    scanned,
    missing,
    recentScans: scans.slice(0, 30),
    trayStats: Object.values(trayStats),
    staffCounts
  });
});

router.post('/sessions/:id/scan', async (req, res) => {
  const sessionId = parseInt(req.params.id, 10);
  const { item_code, stock_item_id, scanned_by, scan_method = 'BARCODE' } = req.body || {};
  const scanner = String(scanned_by || req.user.full_name || req.user.username).trim();

  const session = await db.one(`SELECT * FROM audit_sessions WHERE id = ?`, [sessionId]);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });
  if (session.status !== 'ACTIVE') return res.status(400).json({ error: 'Audit session is already completed' });

  let item = null;
  if (stock_item_id) {
    item = await db.one(`SELECT * FROM stock_items WHERE id = ?`, [parseInt(stock_item_id, 10)]);
  } else if (item_code) {
    item = await db.one(`SELECT * FROM stock_items WHERE item_code = ?`, [String(item_code).trim().toUpperCase()]);
  }

  if (!item) return res.status(404).json({ error: `Barcode / Item "${item_code}" not found in stock` });
  if (item.retired_at) return res.status(400).json({ error: `${item.item_code} (${item.item_name}) is RETIRED` });
  if (item.status === 'SOLD') return res.status(400).json({ error: `${item.item_code} (${item.item_name}) is marked SOLD` });

  // ON CONFLICT: the unique (session, item) pair makes duplicate scans from two phones impossible
  const scan = await db.one(
    `INSERT INTO audit_scans (session_id, stock_item_id, item_code, scanned_by, tray_location, scan_method)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (session_id, stock_item_id) DO NOTHING
     RETURNING *`,
    [sessionId, item.id, item.item_code, scanner, item.tray_location, scan_method]
  );

  if (!scan) {
    const existing = await db.one(`SELECT * FROM audit_scans WHERE session_id = ? AND stock_item_id = ?`, [sessionId, item.id]);
    return res.status(409).json({
      conflict: true,
      error: `Already Scanned by ${existing.scanned_by}`,
      scanned_by: existing.scanned_by,
      scanned_at: existing.scanned_at,
      item
    });
  }

  broadcastAudit('scan', { sessionId, scan, item });
  res.status(201).json({ ok: true, scan, item });
});

router.patch('/items/:stockId/status', async (req, res) => {
  const stockId = parseInt(req.params.stockId, 10);
  const { status } = req.body || {};
  if (!['AVAILABLE', 'AT_KARIGAR', 'POLISH', 'DISPLAY'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const updated = await db.one(
    `UPDATE stock_items SET status = ? WHERE id = ? AND retired_at IS NULL AND status <> 'SOLD' RETURNING *`,
    [status, stockId]
  );
  if (!updated) return res.status(400).json({ error: 'Item not found, retired, or already sold' });
  broadcastAudit('status_updated', updated);
  res.json(updated);
});

module.exports = router;
