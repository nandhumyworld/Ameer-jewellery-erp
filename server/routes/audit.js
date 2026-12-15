const express = require('express');
const { db } = require('../db');

const router = express.Router();

// Connected LAN SSE clients for real-time Multi-Staff Audit sync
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

router.get('/sessions', (req, res) => {
  const sessions = db.prepare(`SELECT * FROM audit_sessions ORDER BY id DESC LIMIT 30`).all();
  res.json(sessions);
});

router.post('/sessions', (req, res) => {
  const { title = 'Tray Stock Audit', tray_filter = 'ALL', category_filter = 'ALL' } = req.body || {};
  const info = db.prepare(`
    INSERT INTO audit_sessions (title, tray_filter, category_filter, status)
    VALUES (?, ?, ?, 'ACTIVE')
  `).run(String(title).trim(), tray_filter, category_filter);
  const session = db.prepare(`SELECT * FROM audit_sessions WHERE id = ?`).get(info.lastInsertRowid);
  broadcastAudit('session_created', session);
  res.status(201).json(session);
});

router.post('/sessions/:id/complete', (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.prepare(`UPDATE audit_sessions SET status = 'COMPLETED', completed_at = datetime('now', 'localtime') WHERE id = ?`).run(id);
  const session = db.prepare(`SELECT * FROM audit_sessions WHERE id = ?`).get(id);
  broadcastAudit('session_completed', session);
  res.json(session);
});

router.get('/sessions/:id/summary', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const session = db.prepare(`SELECT * FROM audit_sessions WHERE id = ?`).get(id);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });

  const trayFilter = req.query.tray || session.tray_filter || 'ALL';
  const catFilter = req.query.category || session.category_filter || 'ALL';

  const where = [`status != 'SOLD'`];
  const params = [];
  if (trayFilter !== 'ALL') {
    where.push(`tray_location = ?`);
    params.push(trayFilter);
  }
  if (catFilter !== 'ALL') {
    where.push(`category = ?`);
    params.push(catFilter);
  }

  const expectedItems = db.prepare(`SELECT * FROM stock_items WHERE ${where.join(' AND ')} ORDER BY tray_location, item_code`).all(...params);
  const scans = db.prepare(`SELECT * FROM audit_scans WHERE session_id = ? ORDER BY id DESC`).all(id);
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
  for (const s of scans) {
    staffCounts[s.scanned_by] = (staffCounts[s.scanned_by] || 0) + 1;
  }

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

router.post('/sessions/:id/scan', (req, res) => {
  const sessionId = parseInt(req.params.id, 10);
  const { item_code, stock_item_id, scanned_by = 'Staff 1', scan_method = 'BARCODE' } = req.body || {};

  const session = db.prepare(`SELECT * FROM audit_sessions WHERE id = ?`).get(sessionId);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });
  if (session.status !== 'ACTIVE') return res.status(400).json({ error: 'Audit session is already completed' });

  let item = null;
  if (stock_item_id) {
    item = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(parseInt(stock_item_id, 10));
  } else if (item_code) {
    item = db.prepare(`SELECT * FROM stock_items WHERE UPPER(item_code) = UPPER(?)`).get(String(item_code).trim());
  }

  if (!item) {
    return res.status(404).json({ error: `Barcode / Item "${item_code}" not found in stock` });
  }
  if (item.status === 'SOLD') {
    return res.status(400).json({ error: `${item.item_code} (${item.item_name}) is marked SOLD` });
  }

  // Atomic duplicate lock check across all LAN devices
  const existing = db.prepare(`SELECT * FROM audit_scans WHERE session_id = ? AND stock_item_id = ?`).get(sessionId, item.id);
  if (existing) {
    return res.status(409).json({
      conflict: true,
      error: `Already Scanned by ${existing.scanned_by}`,
      scanned_by: existing.scanned_by,
      scanned_at: existing.scanned_at,
      item
    });
  }

  try {
    const info = db.prepare(`
      INSERT INTO audit_scans (session_id, stock_item_id, item_code, scanned_by, tray_location, scan_method)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(sessionId, item.id, item.item_code, String(scanned_by).trim(), item.tray_location, scan_method);

    const scan = db.prepare(`SELECT * FROM audit_scans WHERE id = ?`).get(info.lastInsertRowid);
    broadcastAudit('scan', { sessionId, scan, item });
    res.status(201).json({ ok: true, scan, item });
  } catch (err) {
    // Handle race condition UNIQUE constraint
    const race = db.prepare(`SELECT * FROM audit_scans WHERE session_id = ? AND stock_item_id = ?`).get(sessionId, item.id);
    if (race) {
      return res.status(409).json({
        conflict: true,
        error: `Already Scanned by ${race.scanned_by}`,
        scanned_by: race.scanned_by,
        scanned_at: race.scanned_at,
        item
      });
    }
    res.status(500).json({ error: err.message });
  }
});

router.patch('/items/:stockId/status', (req, res) => {
  const stockId = parseInt(req.params.stockId, 10);
  const { status } = req.body || {};
  const allowed = ['AVAILABLE', 'AT_KARIGAR', 'POLISH', 'DISPLAY'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  db.prepare(`UPDATE stock_items SET status = ? WHERE id = ?`).run(status, stockId);
  const updated = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(stockId);
  broadcastAudit('status_updated', updated);
  res.json(updated);
});

module.exports = router;
