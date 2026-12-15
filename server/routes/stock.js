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

// Retired items are hidden from every normal screen.
const ACTIVE = 'retired_at IS NULL';

const cleanPrefix = p => String(p || 'IT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'IT';
const formatCode = (prefix, n) => `${prefix}-${String(n).padStart(3, '0')}`;
const normalizeCode = c => String(c || '').trim().toUpperCase();

// Next code WITHOUT using it up (for showing in the form).
async function previewNextCode(prefix, runner = db) {
  const row = await runner.one(`SELECT last_number FROM item_code_counters WHERE prefix = ?`, [prefix]);
  return formatCode(prefix, Number(row?.last_number || 0) + 1);
}

// Reserve the next code for real. Counter only goes up, so a code is never handed out twice.
async function allocateNextCode(t, prefix) {
  const row = await t.one(
    `INSERT INTO item_code_counters (prefix, last_number) VALUES (?, 1)
     ON CONFLICT (prefix) DO UPDATE SET last_number = item_code_counters.last_number + 1, updated_at = now()
     RETURNING last_number`,
    [prefix]
  );
  return formatCode(prefix, row.last_number);
}

// Finds any item (active OR retired) that already owns this tag, including the same
// prefix+number written with different zero-padding (RG-5 / RG-005).
async function findTagOwner(runner, code) {
  const m = code.match(/^([A-Z0-9]+)-(\d{1,15})$/);
  if (m) {
    return runner.one(
      `SELECT id, item_code, retired_at FROM stock_items
        WHERE item_code = ?
           OR (item_code ~ '^[A-Z0-9]+-[0-9]{1,15}$'
               AND substring(item_code from '^([A-Z0-9]+)-') = ?
               AND substring(item_code from '-([0-9]{1,15})$')::BIGINT = ?::BIGINT)
        LIMIT 1`,
      [code, m[1], m[2]]
    );
  }
  return runner.one(`SELECT id, item_code, retired_at FROM stock_items WHERE item_code = ?`, [code]);
}

function tagTakenMessage(code, owner) {
  return owner.retired_at
    ? `Tag "${code}" was used by retired item ${owner.item_code} and can never be reused`
    : `Tag "${code}" already exists (${owner.item_code})`;
}

router.get('/next-code', async (req, res) => {
  const { category, prefix } = req.query;
  const pfx = cleanPrefix(prefix || CATEGORY_PREFIXES[category] || 'IT');
  res.json({ prefix: pfx, nextCode: await previewNextCode(pfx) });
});

router.get('/filters', async (req, res) => {
  const trays = (await db.all(`SELECT DISTINCT tray_location FROM stock_items WHERE ${ACTIVE} ORDER BY tray_location`)).map(r => r.tray_location);
  const categories = (await db.all(`SELECT DISTINCT category FROM stock_items WHERE ${ACTIVE} ORDER BY category`)).map(r => r.category);
  const summary = await db.one(`
    SELECT
      COUNT(*) AS total_items,
      COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) AS available_items,
      COALESCE(SUM(CASE WHEN status = 'SOLD' THEN 1 ELSE 0 END), 0) AS sold_items,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type LIKE 'Gold%' THEN net_wt ELSE 0 END), 0), 3) AS available_gold_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type = 'Silver' THEN net_wt ELSE 0 END), 0), 3) AS available_silver_wt
    FROM stock_items WHERE ${ACTIVE}
  `);
  res.json({ trays, categories, categoryPrefixes: CATEGORY_PREFIXES, summary });
});

router.get('/by-code/:code', async (req, res) => {
  const code = normalizeCode(req.params.code);
  const item = await db.one(`SELECT * FROM stock_items WHERE item_code = ?`, [code]);
  if (!item) return res.status(404).json({ error: `Item code "${code}" not found` });
  if (item.retired_at) return res.status(410).json({ error: `Item "${code}" is retired and cannot be used` });
  res.json(item);
});

router.get('/', async (req, res) => {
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

  const where = [ACTIVE];
  const params = [];

  if (String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where.push(`(item_code ILIKE ? OR item_name ILIKE ? OR huid ILIKE ? OR tray_location ILIKE ?)`);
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

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(500, Math.max(1, parseInt(limit, 10) || 50));
  const offset = (pageNum - 1) * limitNum;

  const agg = await db.one(
    `SELECT
       COUNT(*) AS c,
       COALESCE(SUM(quantity), 0) AS total_pieces,
       ROUND(COALESCE(SUM(gross_wt), 0), 3) AS total_gross_wt,
       ROUND(COALESCE(SUM(net_wt), 0), 3) AS total_net_wt
     FROM stock_items ${whereSql}`,
    params
  );
  const items = await db.all(`SELECT * FROM stock_items ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, limitNum, offset]);

  res.json({
    items,
    total: agg.c,
    filteredTotals: {
      total_pieces: agg.total_pieces,
      total_gross_wt: agg.total_gross_wt,
      total_net_wt: agg.total_net_wt
    },
    page: pageNum,
    limit: limitNum,
    totalPages: Math.max(1, Math.ceil(agg.c / limitNum))
  });
});

router.post('/', async (req, res) => {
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
  } = req.body || {};

  if (!item_name || !String(item_name).trim()) {
    return res.status(400).json({ error: 'Item Name is required' });
  }
  const gWt = parseFloat(gross_wt);
  const sWt = parseFloat(stone_wt) || 0;
  if (isNaN(gWt) || gWt <= 0) {
    return res.status(400).json({ error: 'Gross Weight must be greater than 0' });
  }
  const netWt = Number(Math.max(0, gWt - sWt).toFixed(3));
  const pfx = cleanPrefix(category_prefix || CATEGORY_PREFIXES[category] || 'IT');
  const requested = normalizeCode(item_code);

  try {
    const created = await db.tx(async t => {
      let finalCode = requested;
      if (finalCode) {
        const owner = await findTagOwner(t, finalCode);
        if (owner) {
          const err = new Error(tagTakenMessage(finalCode, owner));
          err.status = 409;
          throw err;
        }
      } else {
        finalCode = await allocateNextCode(t, pfx);
      }

      return t.one(
        `INSERT INTO stock_items (
           item_code, stock_type, metal_type, category, category_prefix, item_name,
           gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
           huid, tray_location, status, photo_url, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?)
         RETURNING *`,
        [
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
          String(photo_url || ''),
          req.user.username
        ]
      );
    });
    res.status(201).json({ item: created, nextCode: await previewNextCode(pfx) });
  } catch (err) {
    if (err.status === 409 || err.code === '23505') {
      return res.status(409).json({
        error: err.status === 409 ? err.message : `Tag "${requested}" already exists`,
        nextCode: await previewNextCode(pfx)
      });
    }
    throw err;
  }
});

router.patch('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = await db.one(`SELECT * FROM stock_items WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'Item not found' });
  if (existing.retired_at) return res.status(400).json({ error: `Item ${existing.item_code} is retired and cannot be edited` });

  const gross = req.body.gross_wt !== undefined ? parseFloat(req.body.gross_wt) : existing.gross_wt;
  const stone = req.body.stone_wt !== undefined ? parseFloat(req.body.stone_wt) : existing.stone_wt;
  const net = Number(Math.max(0, gross - stone).toFixed(3));

  const updated = await db.one(
    `UPDATE stock_items SET
       item_name = ?, metal_type = ?, category = ?, gross_wt = ?, stone_wt = ?, net_wt = ?,
       quantity = ?, va_percent = ?, making_charge = ?, huid = ?, tray_location = ?, status = ?, photo_url = ?
     WHERE id = ? RETURNING *`,
    [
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
    ]
  );
  res.json(updated);
});

module.exports = router;
module.exports.findTagOwner = findTagOwner;
module.exports.tagTakenMessage = tagTakenMessage;
module.exports.normalizeCode = normalizeCode;
module.exports.cleanPrefix = cleanPrefix;
module.exports.CATEGORY_PREFIXES = CATEGORY_PREFIXES;
