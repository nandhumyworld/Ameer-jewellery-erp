const express = require('express');
const { db } = require('../db');

const router = express.Router();

// Retired items are hidden from every normal screen.
const ACTIVE = 'retired_at IS NULL';

const normalizeCode = c => String(c || '').trim().toUpperCase();
const cleanPrefix = p => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Prefix + number, with or without a hyphen: P050, 95R001, RG-005.
const TAG_RE = /^([0-9]*[A-Z]+)-?(\d{1,15})$/;
const STATUSES = ['AVAILABLE', 'SOLD', 'AT_KARIGAR', 'POLISH', 'DISPLAY'];

const formatCode = (cat, n) =>
  `${cat.prefix}${cat.code_style === 'HYPHEN' ? '-' : ''}${String(n).padStart(cat.min_digits, '0')}`;

const optionalMoney = v => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
};
const optionalText = v => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

// ---------- categories ----------
// Exact name first; otherwise the same name in another letter case (active first).
async function findCategory(runner, name) {
  const n = String(name || '').trim();
  if (!n) return null;
  return (await runner.one(`SELECT * FROM stock_categories WHERE name = ?`, [n]))
    || runner.one(`SELECT * FROM stock_categories WHERE upper(name) = upper(?) ORDER BY is_active DESC, id LIMIT 1`, [n]);
}

// Finds any item (active OR retired) that already owns this tag, in any spelling:
// RG-5 / RG-005 / RG005, P50 / P050, 95R1 / 95R001.
async function findTagOwner(runner, code) {
  const exact = await runner.one(`SELECT id, item_code, retired_at FROM stock_items WHERE item_code = ?`, [code]);
  if (exact) return exact;
  const m = code.match(TAG_RE);
  if (m) {
    // Same expressions as the unique index ux_stock_items_tag_number, so this is an index lookup.
    return runner.one(
      `SELECT id, item_code, retired_at FROM stock_items
        WHERE item_code ~ '^[0-9]*[A-Z]+-{0,1}[0-9]{1,15}$'
          AND (substring(item_code from '^([0-9]*[A-Z]+)-{0,1}[0-9]{1,15}$')) = ?
          AND ((substring(item_code from '^[0-9]*[A-Z]+-{0,1}([0-9]{1,15})$'))::BIGINT) = ?::BIGINT
        LIMIT 1`,
      [m[1], m[2]]
    );
  }
  return null;
}

function tagTakenMessage(code, owner) {
  return owner.retired_at
    ? `Tag "${code}" was used by retired item ${owner.item_code} and can never be reused`
    : `Tag "${code}" already exists (${owner.item_code})`;
}

const seriesFull = (cat, n) => cat.series_end != null && n > cat.series_end;

// Next code WITHOUT using it up (for showing in the form). Skips any number already taken.
async function previewNextCode(cat, runner = db) {
  let n = Math.max(Number(cat.last_number), Number(cat.series_start) - 1) + 1;
  for (let i = 0; i < 1000; i++, n++) {
    if (seriesFull(cat, n)) return null;
    const code = formatCode(cat, n);
    if (!(await findTagOwner(runner, code))) return code;
  }
  return null;
}

// Reserve the next code for real. The counter only goes up (row-locked), and a number that is
// already taken in any spelling is skipped, so a code is never handed out twice.
async function allocateNextCode(t, cat) {
  for (let i = 0; i < 10000; i++) {
    const row = await t.one(
      `UPDATE stock_categories
          SET last_number = GREATEST(last_number, series_start - 1) + 1, updated_at = now()
        WHERE id = ? RETURNING *`,
      [cat.id]
    );
    const n = Number(row.last_number);
    if (seriesFull(row, n)) {
      const err = new Error(`Tag series for ${row.name} is full (last ${row.series_end})`);
      err.status = 409;
      throw err;
    }
    const code = formatCode(row, n);
    if (!(await findTagOwner(t, code))) return code;
  }
  throw new Error('Could not find a free tag number');
}

router.get('/categories', async (req, res) => {
  const all = String(req.query.all || '') === '1';
  const cats = await db.all(
    `SELECT * FROM stock_categories ${all ? '' : 'WHERE is_active'} ORDER BY is_active DESC, sort_order, name`
  );
  for (const c of cats) c.next_code = await previewNextCode(c);
  res.json(cats);
});

// Add a category (admin only). Prefix + number range may not overlap another category,
// and the counter starts above every tag that already uses this prefix in the range.
router.post('/categories', async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Only an admin can add categories' });
  const b = req.body || {};
  const name = String(b.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const prefix = cleanPrefix(b.prefix);
  const codeStyle = b.code_style === 'HYPHEN' ? 'HYPHEN' : 'PLAIN';
  const minDigits = Math.min(8, Math.max(1, parseInt(b.min_digits, 10) || 3));
  const start = Math.max(1, parseInt(b.series_start, 10) || 1);
  const end = b.series_end === undefined || b.series_end === null || String(b.series_end).trim() === ''
    ? null : parseInt(b.series_end, 10);
  if (!name) return res.status(400).json({ error: 'Category name is required' });
  if (!/^[0-9]*[A-Z]+$/.test(prefix)) return res.status(400).json({ error: 'Prefix must be letters (digits allowed only in front, e.g. 95R)' });
  if (end !== null && (!Number.isFinite(end) || end < start)) return res.status(400).json({ error: 'Series end must be after series start' });

  try {
    const created = await db.tx(async t => {
      await db.lock(t, 'stock_categories');
      const same = await findCategory(t, name);
      if (same && (same.is_active || same.name === name)) {
        const e = new Error(`Category "${name}" already exists`); e.status = 409; throw e;
      }
      const clash = await t.one(
        `SELECT name FROM stock_categories
          WHERE prefix = ? AND series_start <= COALESCE(?::BIGINT, 9223372036854775807)
            AND COALESCE(series_end, 9223372036854775807) >= ?::BIGINT
          LIMIT 1`,
        [prefix, end, start]
      );
      if (clash) {
        const e = new Error(`Prefix ${prefix} with numbers ${start}-${end ?? '...'} is already used by ${clash.name}`);
        e.status = 409; throw e;
      }
      const used = await t.one(
        `SELECT COALESCE(MAX((substring(item_code from '^[0-9]*[A-Z]+-{0,1}([0-9]{1,15})$'))::BIGINT), 0) AS hi
           FROM stock_items
          WHERE item_code ~ '^[0-9]*[A-Z]+-{0,1}[0-9]{1,15}$'
            AND substring(item_code from '^([0-9]*[A-Z]+)-{0,1}[0-9]{1,15}$') = ?
            AND (substring(item_code from '^[0-9]*[A-Z]+-{0,1}([0-9]{1,15})$'))::BIGINT BETWEEN ?::BIGINT AND COALESCE(?::BIGINT, 9223372036854775807)`,
        [prefix, start, end]
      );
      return t.one(
        `INSERT INTO stock_categories
           (name, metal_type, prefix, code_style, min_digits, series_start, series_end, last_number, default_va_percent, sort_order, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        [name, String(b.metal_type || 'Gold 916').trim(), prefix, codeStyle, minDigits, start, end,
          Number(used.hi) || 0, Number(parseFloat(b.default_va_percent) || 0), parseInt(b.sort_order, 10) || 100, req.user.username]
      );
    });
    created.next_code = await previewNextCode(created);
    res.status(201).json(created);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: `Category "${name}" already exists` });
    throw err;
  }
});

// Change the default metal / VA / order, or hide a category (admin only). Prefix and series are fixed.
router.patch('/categories/:id', async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Only an admin can change categories' });
  const id = parseInt(req.params.id, 10);
  const cur = await db.one(`SELECT * FROM stock_categories WHERE id = ?`, [id]);
  if (!cur) return res.status(404).json({ error: 'Category not found' });
  const b = req.body || {};
  try {
    const updated = await db.one(
      `UPDATE stock_categories SET metal_type = ?, default_va_percent = ?, is_active = ?, sort_order = ?, updated_at = now()
        WHERE id = ? RETURNING *`,
      [
        b.metal_type !== undefined ? String(b.metal_type).trim() : cur.metal_type,
        b.default_va_percent !== undefined ? Number(parseFloat(b.default_va_percent) || 0) : cur.default_va_percent,
        b.is_active !== undefined ? Boolean(b.is_active) : cur.is_active,
        b.sort_order !== undefined ? parseInt(b.sort_order, 10) || 100 : cur.sort_order,
        id
      ]
    );
    res.json(updated);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: `Another active category is already called "${cur.name}"` });
    throw err;
  }
});

router.get('/next-code', async (req, res) => {
  const cat = await findCategory(db, req.query.category);
  if (!cat) return res.status(404).json({ error: `Unknown category "${req.query.category || ''}"` });
  res.json({ prefix: cat.prefix, category: cat.name, nextCode: await previewNextCode(cat) });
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
  res.json({ trays, categories, summary });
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
    category,
    item_name,
    gross_wt,
    stone_wt = 0,
    quantity = 1,
    va_percent = 0,
    making_charge = 0,
    huid = '',
    tray_location = 'TRAY-A1',
    photo_url = '',
    purity = ''
  } = req.body || {};

  if (!item_name || !String(item_name).trim()) {
    return res.status(400).json({ error: 'Item Name is required' });
  }
  const cat = await findCategory(db, category);
  if (!cat) return res.status(400).json({ error: `Unknown category "${category || ''}". Add it under Categories first.` });
  const metal_type = String(req.body.metal_type || cat.metal_type).trim();
  const fixedPrice = optionalMoney(req.body.fixed_price);
  const gWt = parseFloat(gross_wt);
  const sWt = parseFloat(stone_wt) || 0;
  if (fixedPrice === null && (isNaN(gWt) || gWt <= 0)) {
    return res.status(400).json({ error: 'Gross Weight must be greater than 0 (or give a fixed price)' });
  }
  const gross = isNaN(gWt) ? 0 : Math.max(0, gWt);
  const netWt = Number(Math.max(0, gross - sWt).toFixed(3));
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
        finalCode = await allocateNextCode(t, cat);
      }

      return t.one(
        `INSERT INTO stock_items (
           item_code, stock_type, metal_type, category, category_prefix, item_name,
           gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
           huid, tray_location, status, photo_url, created_by, purity, fixed_price
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?)
         RETURNING *`,
        [
          finalCode,
          stock_type === 'BULK' ? 'BULK' : 'RETAIL',
          metal_type,
          cat.name,
          (finalCode.match(TAG_RE) || [])[1] || cat.prefix,
          String(item_name).trim(),
          Number(gross.toFixed(3)),
          Number(sWt.toFixed(3)),
          netWt,
          Math.max(1, parseInt(quantity, 10) || 1),
          Number(parseFloat(va_percent) || 0),
          Number(parseFloat(making_charge) || 0),
          String(huid || '').trim().toUpperCase(),
          String(tray_location || 'TRAY-A1').trim().toUpperCase(),
          String(photo_url || ''),
          req.user.username,
          String(purity ?? '').trim(),
          fixedPrice
        ]
      );
    });
    const fresh = await db.one(`SELECT * FROM stock_categories WHERE id = ?`, [cat.id]);
    res.status(201).json({ item: created, nextCode: await previewNextCode(fresh) });
  } catch (err) {
    if (err.status === 409 || err.code === '23505') {
      const fresh = await db.one(`SELECT * FROM stock_categories WHERE id = ?`, [cat.id]);
      return res.status(409).json({
        error: err.status === 409 ? err.message : `Tag "${requested}" already exists`,
        nextCode: await previewNextCode(fresh)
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
  if (req.body.status !== undefined && !STATUSES.includes(req.body.status)) {
    return res.status(400).json({ error: `Unknown status "${req.body.status}"` });
  }
  let category = existing.category;
  if (req.body.category !== undefined) {
    const cat = await findCategory(db, req.body.category);
    if (!cat) return res.status(400).json({ error: `Unknown category "${req.body.category}"` });
    category = cat.name;
  }

  const updated = await db.one(
    `UPDATE stock_items SET
       item_name = ?, metal_type = ?, category = ?, gross_wt = ?, stone_wt = ?, net_wt = ?,
       quantity = ?, va_percent = ?, making_charge = ?, huid = ?, tray_location = ?, status = ?, photo_url = ?,
       purity = ?, fixed_price = ?
     WHERE id = ? RETURNING *`,
    [
      req.body.item_name ?? existing.item_name,
      req.body.metal_type ?? existing.metal_type,
      category,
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
      req.body.purity !== undefined ? String(req.body.purity ?? '').trim() : existing.purity,
      req.body.fixed_price !== undefined ? optionalMoney(req.body.fixed_price) : existing.fixed_price,
      id
    ]
  );
  res.json(updated);
});

module.exports = router;
module.exports.findTagOwner = findTagOwner;
module.exports.tagTakenMessage = tagTakenMessage;
module.exports.normalizeCode = normalizeCode;
module.exports.findCategory = findCategory;
module.exports.optionalMoney = optionalMoney;
module.exports.optionalText = optionalText;
module.exports.TAG_RE = TAG_RE;
module.exports.STATUSES = STATUSES;
