const express = require('express');
const { db } = require('../db');

const router = express.Router();

const CATEGORY_PREFIXES = {
  Ring: 'RG',
  Chain: 'CH',
  Earring: 'ER',
  Bangle: 'BG',
  Necklace: 'NK',
  Haram: 'HR',
  Pendant: 'PD',
  Bracelet: 'BR',
  Mangalsutra: 'MS',
  Anklet: 'AN',
  'Gold Coin': 'CN',
  'Silver Coin': 'SC',
  'Pooja Silver': 'PS',
  Silver: 'SL',
  Other: 'IT'
};

function generateNextCode(prefix) {
  const cleanPrefix = (prefix || 'IT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'IT';
  const rows = db
    .prepare(`SELECT item_code FROM stock_items WHERE item_code LIKE ?`)
    .all(`${cleanPrefix}-%`);
  let maxNum = 0;
  const regex = new RegExp(`^${cleanPrefix}-(\\d+)$`, 'i');
  for (const r of rows) {
    const m = r.item_code.match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${cleanPrefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

router.get('/next-code', (req, res) => {
  const { category, prefix } = req.query;
  const pfx = prefix || CATEGORY_PREFIXES[category] || 'IT';
  res.json({ prefix: pfx, nextCode: generateNextCode(pfx) });
});

router.get('/filters', (req, res) => {
  const trays = db.prepare(`SELECT DISTINCT tray_location FROM stock_items ORDER BY tray_location`).all().map(r => r.tray_location);
  const categories = db.prepare(`SELECT DISTINCT category FROM stock_items ORDER BY category`).all().map(r => r.category);
  const summary = db.prepare(`
    SELECT
      COUNT(*) as total_items,
      SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) as available_items,
      SUM(CASE WHEN status = 'SOLD' THEN 1 ELSE 0 END) as sold_items,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type LIKE 'Gold%' THEN net_wt ELSE 0 END), 0), 3) as available_gold_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type = 'Silver' THEN net_wt ELSE 0 END), 0), 3) as available_silver_wt
    FROM stock_items
  `).get();
  res.json({ trays, categories, categoryPrefixes: CATEGORY_PREFIXES, summary });
});

router.get('/by-code/:code', (req, res) => {
  const code = String(req.params.code || '').trim();
  const item = db.prepare(`SELECT * FROM stock_items WHERE UPPER(item_code) = UPPER(?)`).get(code);
  if (!item) return res.status(404).json({ error: `Item code "${code}" not found` });
  res.json(item);
});

router.get('/', (req, res) => {
  const {
    search = '',
    metal_type = 'ALL',
    category = 'ALL',
    tray_location = 'ALL',
    status = 'AVAILABLE',
    stock_type = 'ALL',
    page = '1',
    limit = '50'
  } = req.query;

  const where = [];
  const params = [];

  if (search.trim()) {
    const q = `%${search.trim()}%`;
    where.push(`(item_code LIKE ? OR item_name LIKE ? OR huid LIKE ? OR tray_location LIKE ?)`);
    params.push(q, q, q, q);
  }
  if (metal_type === 'Gold') {
    where.push(`metal_type LIKE 'Gold%'`);
  } else if (metal_type === 'Silver') {
    where.push(`metal_type = 'Silver'`);
  } else if (metal_type !== 'ALL') {
    where.push(`metal_type = ?`);
    params.push(metal_type);
  }
  if (category !== 'ALL') {
    where.push(`category = ?`);
    params.push(category);
  }
  if (tray_location !== 'ALL') {
    where.push(`tray_location = ?`);
    params.push(tray_location);
  }
  if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (stock_type !== 'ALL') {
    where.push(`stock_type = ?`);
    params.push(stock_type);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(500, Math.max(1, parseInt(limit, 10) || 50));
  const offset = (pageNum - 1) * limitNum;

  const agg = db.prepare(`
    SELECT
      COUNT(*) as c,
      COALESCE(SUM(quantity), 0) as total_pieces,
      ROUND(COALESCE(SUM(gross_wt), 0), 3) as total_gross_wt,
      ROUND(COALESCE(SUM(net_wt), 0), 3) as total_net_wt
    FROM stock_items ${whereSql}
  `).get(...params);
  const total = agg.c;
  const items = db
    .prepare(`SELECT * FROM stock_items ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, limitNum, offset);

  res.json({
    items,
    total,
    filteredTotals: {
      total_pieces: agg.total_pieces,
      total_gross_wt: agg.total_gross_wt,
      total_net_wt: agg.total_net_wt
    },
    page: pageNum,
    limit: limitNum,
    totalPages: Math.max(1, Math.ceil(total / limitNum))
  });
});

router.post('/', (req, res) => {
  try {
    const {
      item_code,
      stock_type = 'RETAIL',
      metal_type = 'Gold 916',
      category = 'Ring',
      category_prefix,
      item_name,
      gross_wt,
      stone_wt = 0,
      quantity = 1,
      va_percent = 0,
      making_charge = 0,
      huid = '',
      tray_location = 'TRAY-A1',
      photo_url = ''
    } = req.body;

    if (!item_name || !String(item_name).trim()) {
      return res.status(400).json({ error: 'Item Name is required' });
    }
    const gWt = parseFloat(gross_wt);
    const sWt = parseFloat(stone_wt) || 0;
    if (isNaN(gWt) || gWt <= 0) {
      return res.status(400).json({ error: 'Gross Weight must be greater than 0' });
    }
    const netWt = Number(Math.max(0, gWt - sWt).toFixed(3));
    const pfx = (category_prefix || CATEGORY_PREFIXES[category] || 'IT').toUpperCase();
    const finalCode = (item_code && String(item_code).trim().toUpperCase()) || generateNextCode(pfx);

    const existing = db.prepare(`SELECT id FROM stock_items WHERE UPPER(item_code) = UPPER(?)`).get(finalCode);
    if (existing) {
      return res.status(409).json({ error: `Item code "${finalCode}" already exists` });
    }

    const result = db.prepare(`
      INSERT INTO stock_items (
        item_code, stock_type, metal_type, category, category_prefix, item_name,
        gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
        huid, tray_location, status, photo_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?)
    `).run(
      finalCode,
      stock_type === 'BULK' ? 'BULK' : 'RETAIL',
      metal_type,
      category,
      pfx,
      String(item_name).trim(),
      Number(gWt.toFixed(3)),
      Number(sWt.toFixed(3)),
      netWt,
      Math.max(1, parseInt(quantity, 10) || 1),
      Number(parseFloat(va_percent) || 0),
      Number(parseFloat(making_charge) || 0),
      String(huid || '').trim().toUpperCase(),
      String(tray_location || 'TRAY-A1').trim().toUpperCase(),
      String(photo_url || '')
    );

    const created = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(result.lastInsertRowid);
    const nextSuggestedCode = generateNextCode(pfx);
    res.status(201).json({ item: created, nextCode: nextSuggestedCode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const existing = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(id);
    if (!existing) return res.status(404).json({ error: 'Item not found' });

    const gross = req.body.gross_wt !== undefined ? parseFloat(req.body.gross_wt) : existing.gross_wt;
    const stone = req.body.stone_wt !== undefined ? parseFloat(req.body.stone_wt) : existing.stone_wt;
    const net = Number(Math.max(0, gross - stone).toFixed(3));

    db.prepare(`
      UPDATE stock_items SET
        item_name = ?,
        metal_type = ?,
        category = ?,
        gross_wt = ?,
        stone_wt = ?,
        net_wt = ?,
        quantity = ?,
        va_percent = ?,
        making_charge = ?,
        huid = ?,
        tray_location = ?,
        status = ?,
        photo_url = ?
      WHERE id = ?
    `).run(
      req.body.item_name ?? existing.item_name,
      req.body.metal_type ?? existing.metal_type,
      req.body.category ?? existing.category,
      gross,
      stone,
      net,
      req.body.quantity !== undefined ? parseInt(req.body.quantity, 10) : existing.quantity,
      req.body.va_percent !== undefined ? parseFloat(req.body.va_percent) : existing.va_percent,
      req.body.making_charge !== undefined ? parseFloat(req.body.making_charge) : existing.making_charge,
      req.body.huid !== undefined ? String(req.body.huid).toUpperCase() : existing.huid,
      req.body.tray_location !== undefined ? String(req.body.tray_location).toUpperCase() : existing.tray_location,
      req.body.status ?? existing.status,
      req.body.photo_url ?? existing.photo_url,
      id
    );

    const updated = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(id);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
