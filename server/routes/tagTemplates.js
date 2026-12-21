// Tag templates: named label layouts. Anyone who can print tags may read them; creating, changing
// and deleting need the Tag Designer permission (mounted with requireFeatureForWrites).
const express = require('express');
const { db } = require('../db');

const router = express.Router();

const METALS = ['ALL', 'Gold', 'Silver', 'Imitation'];
const TYPES = ['text', 'field', 'barcode'];
// Item fields a box can show. Keep in step with client/src/lib/tagTemplate.js FIELDS.
const FIELDS = ['item_code', 'item_name', 'category', 'metal_type', 'purity', 'gross_wt', 'stone_wt', 'net_wt',
  'va_percent', 'making_charge', 'fixed_price', 'sale_rate_per_gram', 'huid', 'tray_location', 'shop_name'];
const MAX_ELEMENTS = 40;

class Bad extends Error {}

const num = (v, label, min, max) => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) throw new Bad(`${label} must be a number`);
  if (n < min || n > max) throw new Bad(`${label} must be between ${min} and ${max}`);
  return Math.round(n * 100) / 100;
};
const str = (v, max) => String(v ?? '').slice(0, max);

function cleanTemplate(body) {
  const name = String(body.name ?? '').trim();
  if (!name) throw new Bad('Template name is required');
  if (name.length > 60) throw new Bad('Template name is too long (60 characters at most)');
  const metal_type = METALS.includes(body.metal_type) ? body.metal_type : 'ALL';
  const width_mm = num(body.width_mm, 'Total width', 10, 200);
  const height_mm = num(body.height_mm, 'Height', 5, 100);
  const tail_mm = num(body.tail_mm ?? 0, 'Tail length', 0, width_mm - 5);
  const tail_side = body.tail_side === 'LEFT' ? 'LEFT' : 'RIGHT';
  const offset_x_mm = num(body.offset_x_mm ?? 0, 'Print shift X', -20, 20);
  const offset_y_mm = num(body.offset_y_mm ?? 0, 'Print shift Y', -20, 20);
  const printW = width_mm - tail_mm;

  const list = Array.isArray(body.elements) ? body.elements : [];
  if (list.length > MAX_ELEMENTS) throw new Bad(`At most ${MAX_ELEMENTS} boxes on one tag`);
  const elements = list.map((e, i) => {
    const n = `Box ${i + 1}`;
    if (!TYPES.includes(e?.type)) throw new Bad(`${n}: unknown type`);
    const out = {
      type: e.type,
      x: num(e.x, `${n} X`, 0, printW),
      y: num(e.y, `${n} Y`, 0, height_mm),
      w: num(e.w, `${n} width`, 0.5, printW),
      h: num(e.h, `${n} height`, 0.5, height_mm)
    };
    if (e.type === 'barcode') {
      out.field = 'item_code';
      return out;
    }
    out.font_pt = num(e.font_pt ?? 6, `${n} font size`, 3, 30);
    out.bold = Boolean(e.bold);
    out.italic = Boolean(e.italic);
    out.align = ['left', 'center', 'right'].includes(e.align) ? e.align : 'left';
    if (e.type === 'text') {
      out.text = str(e.text, 60);
    } else {
      if (!FIELDS.includes(e.field)) throw new Bad(`${n}: unknown field "${e.field}"`);
      out.field = e.field;
      out.prefix = str(e.prefix, 20);
      out.suffix = str(e.suffix, 20);
      if (e.decimals !== undefined && e.decimals !== null && e.decimals !== '') out.decimals = num(e.decimals, `${n} decimals`, 0, 3);
    }
    return out;
  });
  return { name, metal_type, width_mm, height_mm, tail_mm, tail_side, offset_x_mm, offset_y_mm, elements, is_default: Boolean(body.is_default) };
}

const send = (res, err) => {
  if (err instanceof Bad) return res.status(400).json({ error: err.message });
  if (err?.code === '23505' && String(err.constraint || err.message).includes('name')) {
    return res.status(409).json({ error: 'A template with this name already exists' });
  }
  throw err;
};

const COLS = `id, name, metal_type, width_mm::float AS width_mm, height_mm::float AS height_mm, tail_mm::float AS tail_mm,
  tail_side, offset_x_mm::float AS offset_x_mm, offset_y_mm::float AS offset_y_mm, elements, is_default,
  created_by, updated_by, updated_at`;

router.get('/', async (req, res) => {
  res.json(await db.all(`SELECT ${COLS} FROM tag_templates ORDER BY CASE metal_type WHEN 'Gold' THEN 1 WHEN 'Silver' THEN 2 WHEN 'Imitation' THEN 3 ELSE 4 END, NOT is_default, lower(name)`));
});

// Save: one default per metal, so marking this one as default clears the old one.
async function save(t, id, tpl, user) {
  if (tpl.is_default) await t.run(`UPDATE tag_templates SET is_default = false WHERE metal_type = ? AND is_default AND id <> ?`, [tpl.metal_type, id || 0]);
  const vals = [tpl.name, tpl.metal_type, tpl.width_mm, tpl.height_mm, tpl.tail_mm, tpl.tail_side, tpl.offset_x_mm, tpl.offset_y_mm,
    JSON.stringify(tpl.elements), tpl.is_default, user];
  if (!id) {
    return t.one(
      `INSERT INTO tag_templates (name, metal_type, width_mm, height_mm, tail_mm, tail_side, offset_x_mm, offset_y_mm, elements, is_default, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?) RETURNING ${COLS}`,
      [...vals, user]
    );
  }
  return t.one(
    `UPDATE tag_templates SET name = ?, metal_type = ?, width_mm = ?, height_mm = ?, tail_mm = ?, tail_side = ?, offset_x_mm = ?,
       offset_y_mm = ?, elements = ?::jsonb, is_default = ?, updated_by = ?, updated_at = now()
     WHERE id = ? RETURNING ${COLS}`,
    [...vals, id]
  );
}

router.post('/', async (req, res) => {
  try {
    const tpl = cleanTemplate(req.body || {});
    res.status(201).json(await db.tx(t => save(t, null, tpl, req.user.username)));
  } catch (err) {
    send(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const tpl = cleanTemplate(req.body || {});
    const saved = await db.tx(t => save(t, id, tpl, req.user.username));
    if (!saved) return res.status(404).json({ error: 'Template not found' });
    res.json(saved);
  } catch (err) {
    send(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const total = await db.one(`SELECT count(*)::int AS n FROM tag_templates`);
  if (total.n <= 1) return res.status(400).json({ error: 'Keep at least one template' });
  const gone = await db.one(`DELETE FROM tag_templates WHERE id = ? RETURNING id, name`, [id]);
  if (!gone) return res.status(404).json({ error: 'Template not found' });
  res.json({ deleted: gone });
});

module.exports = router;
module.exports.FIELDS = FIELDS;
