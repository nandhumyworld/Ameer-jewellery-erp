const express = require('express');
const { db } = require('../db');
const { requireFeature } = require('../auth');
const { planEdit, applyEdit, EditError } = require('../stockEdit');
const {
  parseMetal, resolveMetal, normalizeGoldPurity, goldPurityMessage, unknownMetalMessage, imitationPriceError
} = require('../metal');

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

// The next `count` free codes WITHOUT using them up (for the rows of the multi-row form).
async function previewNextCodes(cat, count, runner = db) {
  const out = [];
  let n = Math.max(Number(cat.last_number), Number(cat.series_start) - 1) + 1;
  for (let i = 0; out.length < count && i < count + 1000; i++, n++) {
    if (seriesFull(cat, n)) break;
    const code = formatCode(cat, n);
    if (!(await findTagOwner(runner, code))) out.push(code);
  }
  return out;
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

// Codes already taken: by any category (any metal, active or hidden) or by tags already in stock.
async function takenPrefixes(runner) {
  const rows = await runner.all(
    `SELECT prefix AS p FROM stock_categories
     UNION SELECT substring(item_code from '^([0-9]*[A-Z]+)-{0,1}[0-9]{1,15}$') FROM stock_items
      WHERE item_code ~ '^[0-9]*[A-Z]+-{0,1}[0-9]{1,15}$'`
  );
  return new Set(rows.map(r => r.p).filter(Boolean));
}

// A free 2-4 letter code from the name: initials, then the start of the name, then other letters.
// "NOSE PIN" -> NP, "BANGLE" -> BA (or BAN, BANG ...), "92.50 RING" -> RI ...
function generatePrefix(name, taken) {
  const words = String(name).toUpperCase().split(/[^A-Z0-9]+/).map(w => w.replace(/[^A-Z]/g, '')).filter(Boolean);
  const letters = words.join('');
  if (!letters) return null;
  const tries = [];
  const initials = words.map(w => w[0]).join('');
  if (initials.length >= 2) tries.push(initials.slice(0, 4));
  for (let n = 2; n <= 4; n++) tries.push(letters.slice(0, n));
  if (words.length > 1) for (let n = 2; n <= 3; n++) tries.push(words[0][0] + words[words.length - 1].slice(0, n));
  for (const c of letters.slice(1)) tries.push(letters[0] + c);
  for (const c of letters.slice(2)) tries.push(letters.slice(0, 2) + c);
  const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of AZ) for (const c of AZ) tries.push(letters[0] + a + c);
  return tries.find(p => p.length >= 2 && p.length <= 4 && !taken.has(p)) || null;
}

const canAddCategory = user => user && (user.role === 'ADMIN' || (user.features || []).includes('CATEGORY_ADD'));

// Add a category: Admin, or a role the admin gave "Add Categories". No two categories may share a
// name or a code; an empty code is generated from the name. Gold numbers from 9001 (4 digits) like
// the existing gold tags, silver and imitation from 001. The counter starts above any tag that
// already uses the code.
router.post('/categories', async (req, res) => {
  if (!canAddCategory(req.user)) return res.status(403).json({ error: 'Your role may not add categories. Ask the admin.' });
  const b = req.body || {};
  const name = String(b.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const givenPrefix = cleanPrefix(b.prefix);
  if (!name) return res.status(400).json({ error: 'Category name is required' });
  if (givenPrefix && !/^[0-9]*[A-Z]+$/.test(givenPrefix)) return res.status(400).json({ error: 'Code must be letters (digits allowed only in front, e.g. 95R)' });
  if (givenPrefix && (givenPrefix.length < 2 || givenPrefix.length > 4)) return res.status(400).json({ error: 'Code must be 2 to 4 characters' });
  const catMetal = parseMetal(b.metal_type || 'Gold');
  if (!catMetal) return res.status(400).json({ error: unknownMetalMessage(b.metal_type) });
  let catPurity = String(b.default_purity ?? '').trim() || catMetal.karat;
  if (catMetal.metal === 'Gold') {
    catPurity = normalizeGoldPurity(catPurity || '916');
    if (!catPurity) return res.status(400).json({ error: goldPurityMessage(b.default_purity) });
  }
  const isGold = catMetal.metal === 'Gold';
  const codeStyle = b.code_style === 'HYPHEN' ? 'HYPHEN' : 'PLAIN';
  const minDigits = Math.min(8, Math.max(1, parseInt(b.min_digits, 10) || (isGold ? 4 : 3)));
  const start = Math.max(1, parseInt(b.series_start, 10) || (isGold ? 9001 : 1));
  const end = b.series_end === undefined || b.series_end === null || String(b.series_end).trim() === ''
    ? null : parseInt(b.series_end, 10);
  if (end !== null && (!Number.isFinite(end) || end < start)) return res.status(400).json({ error: 'Series end must be after series start' });

  try {
    const created = await db.tx(async t => {
      await db.lock(t, 'stock_categories');
      const same = await findCategory(t, name);
      if (same && (same.is_active || same.name === name)) {
        const e = new Error(`Category "${name}" already exists (${same.metal_type})`); e.status = 409; throw e;
      }
      let prefix = givenPrefix;
      if (prefix) {
        const owner = await t.one(`SELECT name FROM stock_categories WHERE prefix = ? ORDER BY is_active DESC LIMIT 1`, [prefix]);
        if (owner) { const e = new Error(`Code ${prefix} is already used by ${owner.name}`); e.status = 409; throw e; }
      } else {
        prefix = generatePrefix(name, await takenPrefixes(t));
        if (!prefix) { const e = new Error('Could not make a code from this name. Type a 2-4 letter code.'); e.status = 400; throw e; }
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
           (name, metal_type, default_purity, prefix, code_style, min_digits, series_start, series_end, last_number, default_va_percent, sort_order, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        [name, catMetal.metal, catPurity, prefix, codeStyle, minDigits, start, end,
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
  const newMetal = b.metal_type !== undefined ? parseMetal(b.metal_type) : null;
  if (b.metal_type !== undefined && !newMetal) return res.status(400).json({ error: unknownMetalMessage(b.metal_type) });
  const newPurity = b.default_purity !== undefined
    ? String(b.default_purity ?? '').trim()
    : newMetal && newMetal.karat ? newMetal.karat : cur.default_purity;
  try {
    const updated = await db.one(
      `UPDATE stock_categories SET metal_type = ?, default_purity = ?, default_va_percent = ?, is_active = ?, sort_order = ?, updated_at = now()
        WHERE id = ? RETURNING *`,
      [
        newMetal ? newMetal.metal : cur.metal_type,
        newPurity,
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

router.get('/next-codes', async (req, res) => {
  const cat = await findCategory(db, req.query.category);
  if (!cat) return res.status(404).json({ error: `Unknown category "${req.query.category || ''}"` });
  const count = Math.min(200, Math.max(1, parseInt(req.query.count, 10) || 1));
  res.json({ category: cat.name, codes: await previewNextCodes(cat, count) });
});

router.get('/next-code', async (req, res) => {
  const cat = await findCategory(db, req.query.category);
  if (!cat) return res.status(404).json({ error: `Unknown category "${req.query.category || ''}"` });
  res.json({ prefix: cat.prefix, category: cat.name, nextCode: await previewNextCode(cat) });
});

router.get('/filters', async (req, res) => {
  const trays = (await db.all(`SELECT DISTINCT tray_location FROM stock_items WHERE ${ACTIVE} ORDER BY tray_location`)).map(r => r.tray_location);
  const categories = (await db.all(`SELECT DISTINCT category FROM stock_items WHERE ${ACTIVE} ORDER BY category`)).map(r => r.category);
  const purities = (await db.all(`SELECT DISTINCT purity FROM stock_items WHERE ${ACTIVE} AND purity <> '' ORDER BY purity`)).map(r => r.purity);
  const summary = await db.one(`
    SELECT
      COUNT(*) AS total_items,
      COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) AS available_items,
      COALESCE(SUM(CASE WHEN status = 'SOLD' THEN 1 ELSE 0 END), 0) AS sold_items,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type LIKE 'Gold%' THEN net_wt ELSE 0 END), 0), 3) AS available_gold_wt,
      ROUND(COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type = 'Silver' THEN net_wt ELSE 0 END), 0), 3) AS available_silver_wt,
      COALESCE(SUM(CASE WHEN status = 'AVAILABLE' AND metal_type = 'Imitation' THEN quantity ELSE 0 END), 0) AS available_imitation_pcs,
      COALESCE(SUM(CASE WHEN lot_check <> '' THEN 1 ELSE 0 END), 0) AS needs_check
    FROM stock_items WHERE ${ACTIVE}
  `);
  res.json({ trays, categories, purities, summary });
});

router.get('/by-code/:code', async (req, res) => {
  const code = normalizeCode(req.params.code);
  const item = await db.one(`SELECT * FROM stock_items WHERE item_code = ?`, [code]);
  if (!item) return res.status(404).json({ error: `Item code "${code}" not found` });
  if (item.retired_at) return res.status(410).json({ error: `Item "${code}" is retired and cannot be used` });
  res.json(item);
});

// Shared list filters for the Stock page list and the "export for editing" download.
function buildStockWhere(q) {
  const {
    search = '',
    metal_type = 'ALL',
    category = 'ALL',
    tray_location = 'ALL',
    status = 'AVAILABLE',
    stock_type = 'ALL',
    purity = 'ALL'
  } = q;
  const where = [ACTIVE];
  const params = [];

  if (String(search).trim()) {
    const s = `%${String(search).trim()}%`;
    where.push(`(item_code ILIKE ? OR item_name ILIKE ? OR huid ILIKE ? OR tray_location ILIKE ?)`);
    params.push(s, s, s, s);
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
  if (status === 'NEEDS_CHECK') {
    where.push(`lot_check <> ''`);
  } else if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (stock_type !== 'ALL') {
    where.push(`stock_type = ?`);
    params.push(stock_type);
  }
  if (purity !== 'ALL') {
    where.push(`purity = ?`);
    params.push(String(purity));
  }
  return { whereSql: `WHERE ${where.join(' AND ')}`, params };
}

router.get('/', async (req, res) => {
  const { page = '1', limit = '50' } = req.query;
  const { whereSql, params } = buildStockWhere(req.query);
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

// Rows for the "export for editing" Excel file: the Stock page filters, without sold items.
// The tag number is the key and row_version tells the upload whether the item changed since.
router.get('/export-for-edit', requireFeature('STOCK_EDIT'), async (req, res) => {
  const { whereSql, params } = buildStockWhere(req.query);
  // created_at / last_printed_at / print_count are for reference: the update upload ignores them.
  const rows = await db.all(
    `SELECT item_code, row_version, item_name, category, metal_type, purity, gross_wt, stone_wt, net_wt,
            va_percent, making_charge, fixed_price, huid, tray_location, status, stock_type, quantity,
            to_char(created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
            to_char(p.last_printed_at, 'YYYY-MM-DD HH24:MI') AS last_printed_at,
            COALESCE(p.print_count, 0) AS print_count
       FROM stock_items
       LEFT JOIN (SELECT stock_item_id, MAX(printed_at) AS last_printed_at, SUM(copies) AS print_count
                    FROM tag_print_log GROUP BY stock_item_id) p ON p.stock_item_id = stock_items.id
       ${whereSql} AND status <> 'SOLD' ORDER BY item_code`,
    params
  );
  res.json({ rows });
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
  const metal = resolveMetal(req.body.metal_type, purity, cat);
  if (metal.error) return res.status(400).json({ error: metal.error });
  const metal_type = metal.metal;
  const fixedPrice = optionalMoney(req.body.fixed_price);
  const priceError = imitationPriceError(metal_type, fixedPrice);
  if (priceError) return res.status(400).json({ error: priceError });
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
           huid, tray_location, status, photo_url, created_by, purity, fixed_price, purchase_price
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?)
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
          metal.purity,
          fixedPrice,
          optionalMoney(req.body.purchase_price)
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

// Same tag in any spelling (P50 = P050 = P-050) gives the same key.
const tagKey = code => {
  const m = code.match(TAG_RE);
  return m ? `${m[1]}#${BigInt(m[2])}` : code;
};

// The multi-row form: N pieces of one design, one tag each. A row may carry its own tag (typed
// over the suggested one), name, weight, HUID and price; otherwise the next free tag is used.
// Imitation pricing: FIXED (each row's price, or the MRP at the top) or GRAM_RATE (weight x rate
// per gram becomes the row's fixed sale price). Purchase price is optional and never billed.
router.post('/batch', async (req, res) => {
  const b = req.body || {};
  const pieces = Array.isArray(b.pieces) ? b.pieces : [];
  if (!pieces.length) return res.status(400).json({ error: 'Enter at least one piece' });
  if (pieces.length > 200) return res.status(400).json({ error: 'At most 200 pieces at a time' });
  const cat = await findCategory(db, b.category);
  if (!cat) return res.status(400).json({ error: `Unknown category "${b.category || ''}". Add it under Categories first.` });
  const metal = resolveMetal(b.metal_type, b.purity, cat);
  if (metal.error) return res.status(400).json({ error: metal.error });
  const isImitation = metal.metal === 'Imitation';
  // Imitation may leave the name blank: the category name is used.
  const baseName = String(b.item_name || '').trim() || (isImitation ? cat.name : '');
  const gramRate = isImitation && b.pricing_mode === 'GRAM_RATE';
  const ratePerGram = gramRate ? optionalMoney(b.rate_per_gram) : null;
  if (gramRate && ratePerGram === null) return res.status(400).json({ error: 'Enter the rate per gram' });

  const rows = [];
  const seen = new Map();
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i] || {};
    const at = `Row ${i + 1}`;
    const name = String(p.item_name || baseName).trim();
    const gross = Number(parseFloat(p.gross_wt));
    const stone = Number(parseFloat(p.stone_wt) || 0);
    let fixedPrice = optionalMoney(p.fixed_price ?? b.fixed_price);
    if (!name) return res.status(400).json({ error: `${at}: Item Name is required` });
    if (gramRate) {
      if (!(gross > 0)) return res.status(400).json({ error: `${at}: enter the weight (price is weight x rate)` });
      fixedPrice = optionalMoney(p.fixed_price) ?? Number((gross * ratePerGram).toFixed(2));
    }
    if (fixedPrice === null && !(gross > 0)) return res.status(400).json({ error: `${at}: Gross Weight must be greater than 0` });
    const priceError = imitationPriceError(metal.metal, fixedPrice);
    if (priceError) return res.status(400).json({ error: `${at}: ${priceError}` });
    if (stone < 0 || (gross > 0 && stone > gross)) return res.status(400).json({ error: `${at}: Stone weight can't be more than gross weight` });
    const code = normalizeCode(p.item_code);
    if (code) {
      if (!/^[A-Z0-9][A-Z0-9/_-]{0,39}$/.test(code)) return res.status(400).json({ error: `${at}: tag may only contain letters, numbers, - / _` });
      const key = tagKey(code);
      if (seen.has(key)) return res.status(400).json({ error: `${at}: tag ${code} is also on row ${seen.get(key)}` });
      seen.set(key, i + 1);
    }
    const g = gross > 0 ? Number(gross.toFixed(3)) : 0;
    rows.push({
      code, name, gross: g, stone: Number(stone.toFixed(3)), net: Number(Math.max(0, g - stone).toFixed(3)), fixedPrice,
      huid: String(p.huid || '').trim().toUpperCase(),
      purchase: optionalMoney(p.purchase_price ?? b.purchase_price)
    });
  }

  try {
    const created = await db.tx(async t => {
      // Typed tags first, so a suggested number can't be handed to another row in this batch.
      for (const r of rows) {
        if (!r.code) continue;
        const owner = await findTagOwner(t, r.code);
        if (owner) { const e = new Error(tagTakenMessage(r.code, owner)); e.status = 409; throw e; }
      }
      // Hand out the next free tags for the other rows BEFORE saving anything: a typed tag raises
      // the category counter when saved, and the rows must get the tags the form showed.
      const codes = [];
      for (const r of rows) {
        let code = r.code;
        if (!code) {
          do { code = await allocateNextCode(t, cat); } while (seen.has(tagKey(code)));
        }
        codes.push(code);
      }
      const out = [];
      for (const [i, r] of rows.entries()) {
        const code = codes[i];
        out.push(await t.one(
          `INSERT INTO stock_items (
             item_code, stock_type, metal_type, category, category_prefix, item_name,
             gross_wt, stone_wt, net_wt, quantity, va_percent, making_charge,
             huid, tray_location, status, photo_url, created_by, purity, fixed_price,
             pricing_mode, sale_rate_per_gram, purchase_price
           ) VALUES (?, 'RETAIL', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'AVAILABLE', '', ?, ?, ?, ?, ?, ?)
           RETURNING *`,
          [
            code,
            metal.metal,
            cat.name,
            (code.match(TAG_RE) || [])[1] || cat.prefix,
            r.name, r.gross, r.stone, r.net,
            isImitation ? 0 : Number(parseFloat(b.va_percent) || 0),
            isImitation ? 0 : Number(parseFloat(b.making_charge) || 0),
            r.huid,
            String(b.tray_location || 'MAIN STORE').trim().toUpperCase(),
            req.user.username,
            metal.purity,
            r.fixedPrice,
            gramRate ? 'GRAM_RATE' : 'WEIGHT', // the database turns WEIGHT + price into FIXED
            ratePerGram,
            r.purchase
          ]
        ));
      }
      return out;
    });
    const fresh = await db.one(`SELECT * FROM stock_categories WHERE id = ?`, [cat.id]);
    res.status(201).json({ items: created, nextCode: await previewNextCode(fresh) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: 'One of these tags already exists. Refresh the tag numbers and try again.' });
    throw err;
  }
});

// Tags sent to the printer: [{ id, copies }]. Called when Print is pressed in the tag window.
router.post('/print-log', async (req, res) => {
  const list = Array.isArray(req.body?.items) ? req.body.items : [];
  const wanted = list
    .map(x => ({ id: parseInt(x?.id, 10), copies: Math.min(500, Math.max(1, parseInt(x?.copies, 10) || 1)) }))
    .filter(x => x.id > 0)
    .slice(0, 500);
  if (!wanted.length) return res.status(400).json({ error: 'No items to log' });
  const template = String(req.body?.template_name || '').trim().slice(0, 100);
  const logged = await db.tx(async t => {
    let n = 0;
    for (const w of wanted) {
      const r = await t.one(
        `INSERT INTO tag_print_log (stock_item_id, item_code, copies, template_name, printed_by)
         SELECT id, item_code, ?, ?, ? FROM stock_items WHERE id = ? RETURNING id`,
        [w.copies, template, req.user.username, w.id]
      );
      if (r) n++;
    }
    return n;
  });
  res.status(201).json({ logged });
});

// Edit an item. The tag number is locked; sold and retired items can't be changed.
// Every changed field is written to the item's history. Send row_version to refuse
// the save if someone else changed the item since it was opened.
router.patch('/:id', requireFeature('STOCK_EDIT'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const patch = { ...(req.body || {}) };
  const expectVersion = patch.row_version;
  delete patch.row_version;
  try {
    const result = await db.tx(async t => {
      const existing = await t.one(`SELECT * FROM stock_items WHERE id = ? FOR UPDATE`, [id]);
      if (!existing) throw new EditError('Item not found', 404);
      if (expectVersion !== undefined && expectVersion !== null && Number(expectVersion) !== Number(existing.row_version)) {
        throw new EditError(`${existing.item_code} was changed by someone else just now. Close and open it again.`, 409);
      }
      const plan = await planEdit(existing, patch, name => findCategory(t, name));
      const item = await applyEdit(t, existing, plan, req.user.username, 'EDIT');
      return { item, changes: plan.changes };
    });
    res.json(result);
  } catch (err) {
    if (err instanceof EditError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

router.get('/:id/history', requireFeature('STOCK_EDIT'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const item = await db.one(`SELECT id, item_code, item_name, created_at, created_by FROM stock_items WHERE id = ?`, [id]);
  if (!item) return res.status(404).json({ error: 'Item not found' });
  const history = await db.all(
    `SELECT field, old_value, new_value, source, changed_by, changed_at
       FROM stock_item_history WHERE stock_item_id = ? ORDER BY id DESC LIMIT 500`,
    [id]
  );
  const prints = await db.all(
    `SELECT copies, template_name, printed_by, printed_at FROM tag_print_log WHERE stock_item_id = ? ORDER BY id DESC LIMIT 200`,
    [id]
  );
  res.json({ item, history, prints });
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
