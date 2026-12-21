const express = require('express');
const { db } = require('../db');
const { findTagOwner, normalizeCode } = require('./stock');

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

const userName = u => String(u.full_name || u.username).trim();
const METAL_FILTERS = ['ALL', 'Gold', 'Silver', 'Imitation'];

// Which filters a summary uses: what the screen asks for, else what the audit was started with.
const filtersFor = (session, q = {}) => ({
  tray: q.tray || session.tray_filter || 'ALL',
  category: q.category || session.category_filter || 'ALL',
  metal: METAL_FILTERS.includes(q.metal) ? q.metal : (session.metal_filter || 'ALL')
});

router.post('/sessions', async (req, res) => {
  const { title = 'Tray Stock Audit', tray_filter = 'ALL', category_filter = 'ALL', metal_filter = 'ALL' } = req.body || {};
  const metal = METAL_FILTERS.includes(metal_filter) ? metal_filter : 'ALL';
  const session = await db.one(
    `INSERT INTO audit_sessions (title, tray_filter, category_filter, metal_filter, status, started_by)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?) RETURNING *`,
    [String(title).trim() || 'Tray Stock Audit', tray_filter, category_filter, metal, userName(req.user)]
  );
  broadcastAudit('session_created', session);
  res.status(201).json(session);
});

// Expected items, what was found, and what is missing. A bulk lot counts as found only when
// all its pieces were counted; until then it is listed as missing with "x of y found".
async function buildSummary(session, { tray: trayFilter, category: catFilter, metal: metalFilter = 'ALL' }) {
  const where = [`status != 'SOLD'`, `retired_at IS NULL`];
  const params = [];
  if (metalFilter === 'Gold') {
    where.push(`metal_type LIKE 'Gold%'`); // older rows may still say "Gold 916"
  } else if (metalFilter !== 'ALL') {
    where.push(`metal_type = ?`);
    params.push(metalFilter);
  }
  if (trayFilter !== 'ALL') {
    where.push(`tray_location = ?`);
    params.push(trayFilter);
  }
  if (catFilter !== 'ALL') {
    where.push(`category = ?`);
    params.push(catFilter);
  }

  const expectedItems = await db.all(`SELECT * FROM stock_items WHERE ${where.join(' AND ')} ORDER BY tray_location, item_code`, params);
  const scans = await db.all(`SELECT * FROM audit_scans WHERE session_id = ? ORDER BY id DESC`, [session.id]);
  const scanMap = new Map(scans.map(s => [s.stock_item_id, s]));

  const scanned = [];
  const missing = [];
  const trayStats = {};
  let expectedPieces = 0;
  let foundPieces = 0;

  for (const item of expectedItems) {
    const t = item.tray_location || 'UNASSIGNED';
    if (!trayStats[t]) trayStats[t] = { tray: t, total: 0, scanned: 0, missing: 0 };
    trayStats[t].total += 1;

    const need = item.stock_type === 'BULK' ? Math.max(1, Number(item.quantity) || 0) : 1;
    const scanRecord = scanMap.get(item.id);
    const found = scanRecord ? Math.min(need, Number(scanRecord.pieces) || 1) : 0;
    expectedPieces += need;
    foundPieces += found;

    const row = { ...item, pieces_needed: need, pieces_found: found, scan: scanRecord || null };
    if (scanRecord && found >= need) {
      trayStats[t].scanned += 1;
      scanned.push(row);
    } else {
      trayStats[t].missing += 1;
      missing.push(row);
    }
  }

  const staffCounts = {};
  for (const s of scans) staffCounts[s.scanned_by] = (staffCounts[s.scanned_by] || 0) + 1;

  return {
    session,
    totalExpected: expectedItems.length,
    totalScanned: scanned.length,
    totalMissing: missing.length,
    expectedPieces,
    foundPieces,
    scanned,
    missing,
    recentScans: scans.slice(0, 30),
    trayStats: Object.values(trayStats),
    staffCounts
  };
}

// Close an audit. No more scans are accepted afterwards; the result stays viewable.
router.post('/sessions/:id/complete', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const current = await db.one(`SELECT * FROM audit_sessions WHERE id = ?`, [id]);
  if (!current) return res.status(404).json({ error: 'Audit session not found' });
  if (current.status !== 'ACTIVE') return res.status(400).json({ error: 'This audit is already completed' });
  const session = await db.one(
    `UPDATE audit_sessions SET status = 'COMPLETED', completed_at = now(), completed_by = ? WHERE id = ? AND status = 'ACTIVE' RETURNING *`,
    [userName(req.user), id]
  );
  if (!session) return res.status(400).json({ error: 'This audit is already completed' });
  broadcastAudit('session_completed', session);
  res.json(await buildSummary(session, filtersFor(session)));
});

router.get('/sessions/:id/summary', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const session = await db.one(`SELECT * FROM audit_sessions WHERE id = ?`, [id]);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });
  res.json(await buildSummary(session, filtersFor(session, req.query)));
});

// Record a scan. The scanner is always the logged-in user. The tag is found however it is
// written (P50 = P050 = P-050). Each scan of a bulk lot counts one more piece, up to its quantity.
router.post('/sessions/:id/scan', async (req, res) => {
  const sessionId = parseInt(req.params.id, 10);
  const { item_code, stock_item_id, scan_method = 'BARCODE' } = req.body || {};
  const scanner = userName(req.user);
  const method = scan_method === 'MANUAL_MARK_FOUND' ? 'MANUAL_MARK_FOUND' : 'BARCODE';

  const session = await db.one(`SELECT * FROM audit_sessions WHERE id = ?`, [sessionId]);
  if (!session) return res.status(404).json({ error: 'Audit session not found' });
  if (session.status !== 'ACTIVE') return res.status(400).json({ error: 'This audit is already completed. Start a new audit to scan.' });

  let item = null;
  if (stock_item_id) {
    item = await db.one(`SELECT * FROM stock_items WHERE id = ?`, [parseInt(stock_item_id, 10)]);
  } else if (item_code) {
    const owner = await findTagOwner(db, normalizeCode(item_code));
    if (owner) item = await db.one(`SELECT * FROM stock_items WHERE id = ?`, [owner.id]);
  }

  if (!item) return res.status(404).json({ error: `Tag "${item_code}" not found in stock` });
  if (item.retired_at) return res.status(400).json({ error: `${item.item_code} (${item.item_name}) is RETIRED` });
  if (item.status === 'SOLD') return res.status(400).json({ error: `${item.item_code} (${item.item_name}) is marked SOLD` });

  const isLot = item.stock_type === 'BULK';
  const need = isLot ? Math.max(1, Number(item.quantity) || 0) : 1;
  // "Mark found" on a lot means every piece is there.
  const firstPieces = isLot && method === 'MANUAL_MARK_FOUND' ? need : 1;

  // The unique (session, item) pair makes duplicate scans from two phones impossible.
  // For a lot, a repeat scan adds one piece until all pieces are counted.
  const scan = await db.one(
    `INSERT INTO audit_scans (session_id, stock_item_id, item_code, scanned_by, tray_location, scan_method, pieces)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (session_id, stock_item_id) DO UPDATE
       SET pieces = CASE WHEN ? THEN ?::int ELSE audit_scans.pieces + 1 END
       WHERE ?::boolean AND audit_scans.pieces < ?::int
     RETURNING *`,
    [sessionId, item.id, item.item_code, scanner, item.tray_location, method, firstPieces,
      method === 'MANUAL_MARK_FOUND', need, isLot, need]
  );

  if (!scan) {
    const existing = await db.one(`SELECT * FROM audit_scans WHERE session_id = ? AND stock_item_id = ?`, [sessionId, item.id]);
    return res.status(409).json({
      conflict: true,
      error: isLot
        ? `All ${need} pieces of ${item.item_code} are already counted`
        : `Already scanned by ${existing.scanned_by}`,
      scanned_by: existing.scanned_by,
      scanned_at: existing.scanned_at,
      item
    });
  }

  const result = { ok: true, scan, item, pieces_found: Math.min(need, scan.pieces), pieces_needed: need };
  broadcastAudit('scan', { sessionId, ...result });
  res.status(201).json(result);
});

router.patch('/items/:stockId/status', async (req, res) => {
  const stockId = parseInt(req.params.stockId, 10);
  const { status } = req.body || {};
  if (!['AVAILABLE', 'AT_KARIGAR', 'POLISH', 'DISPLAY'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const updated = await db.tx(async t => {
    const before = await t.one(`SELECT * FROM stock_items WHERE id = ? AND retired_at IS NULL AND status <> 'SOLD' FOR UPDATE`, [stockId]);
    if (!before) return null;
    if (before.status === status) return before;
    const after = await t.one(`UPDATE stock_items SET status = ? WHERE id = ? RETURNING *`, [status, stockId]);
    await t.run(
      `INSERT INTO stock_item_history (stock_item_id, item_code, field, old_value, new_value, source, changed_by)
       VALUES (?, ?, 'status', ?, ?, 'AUDIT', ?)`,
      [before.id, before.item_code, before.status, status, req.user.username]
    );
    return after;
  });
  if (!updated) return res.status(400).json({ error: 'Item not found, retired, or already sold' });
  broadcastAudit('status_updated', updated);
  res.json(updated);
});

module.exports = router;
