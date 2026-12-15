const express = require('express');
const { db } = require('../db');

const router = express.Router();

function getSettingsMap() {
  const rows = db.prepare(`SELECT key, value FROM settings`).all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

router.get('/', (req, res) => {
  const settings = getSettingsMap();
  // Never leak admin_pin directly in public GET
  const { admin_pin, ...safeSettings } = settings;
  const tagSettings = db.prepare(`SELECT * FROM tag_settings WHERE id = 1`).get();
  res.json({ settings: safeSettings, tagSettings });
});

router.put('/', (req, res) => {
  const updates = req.body || {};
  const upsert = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now', 'localtime'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (k === 'admin_pin' && String(v).trim().length !== 4) continue;
      upsert.run(k, String(v));
    }
  });
  tx();
  const settings = getSettingsMap();
  const { admin_pin, ...safeSettings } = settings;
  res.json({ settings: safeSettings });
});

router.put('/tag', (req, res) => {
  const t = req.body || {};
  db.prepare(`
    UPDATE tag_settings SET
      tag_width_mm = ?,
      tag_height_mm = ?,
      tail_length_mm = ?,
      barcode_count = ?,
      front_offset_x = ?,
      front_offset_y = ?,
      back_offset_x = ?,
      back_offset_y = ?,
      font_size_pt = ?,
      show_shop_name = ?,
      show_barcode = ?,
      show_item_code = ?,
      show_gross_wt = ?,
      show_net_wt = ?,
      show_purity = ?,
      show_va = ?,
      show_huid = ?,
      show_bis_logo = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = 1
  `).run(
    Number(t.tag_width_mm) || 50,
    Number(t.tag_height_mm) || 15,
    Number(t.tail_length_mm) ?? 30,
    Number(t.barcode_count) === 1 ? 1 : 2,
    Number(t.front_offset_x) || 0,
    Number(t.front_offset_y) || 0,
    Number(t.back_offset_x) || 0,
    Number(t.back_offset_y) || 0,
    Number(t.font_size_pt) || 7,
    t.show_shop_name ? 1 : 0,
    t.show_barcode ? 1 : 0,
    t.show_item_code ? 1 : 0,
    t.show_gross_wt ? 1 : 0,
    t.show_net_wt ? 1 : 0,
    t.show_purity ? 1 : 0,
    t.show_va ? 1 : 0,
    t.show_huid ? 1 : 0,
    t.show_bis_logo ? 1 : 0
  );
  const tagSettings = db.prepare(`SELECT * FROM tag_settings WHERE id = 1`).get();
  res.json({ tagSettings });
});

router.post('/verify-pin', (req, res) => {
  const { pin } = req.body || {};
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'admin_pin'`).get();
  const valid = row && String(pin || '') === String(row.value);
  if (!valid) return res.status(403).json({ valid: false, error: 'Invalid 4-digit Admin PIN' });
  res.json({ valid: true });
});

module.exports = router;
