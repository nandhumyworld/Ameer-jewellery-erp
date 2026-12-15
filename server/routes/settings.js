const express = require('express');
const { db } = require('../db');
const { requireFeature, checkAdminPin } = require('../auth');

const router = express.Router();

async function getSafeSettings() {
  const rows = await db.all(`SELECT key, value FROM settings`);
  const map = {};
  for (const r of rows) if (r.key !== 'admin_pin') map[r.key] = r.value; // never send the PIN
  return map;
}

router.get('/', async (req, res) => {
  const tagSettings = await db.one(`SELECT * FROM tag_settings WHERE id = 1`);
  res.json({ settings: await getSafeSettings(), tagSettings });
});

// Rates and shop settings. The admin PIN can only be changed by an ADMIN who knows the current PIN.
router.put('/', requireFeature('RATES'), async (req, res) => {
  const updates = { ...(req.body || {}) };

  if (updates.admin_pin !== undefined) {
    const newPin = String(updates.admin_pin).trim();
    delete updates.admin_pin;
    if (req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Only an admin can change the Admin PIN' });
    if (!/^\d{4}$/.test(newPin)) return res.status(400).json({ error: 'Admin PIN must be exactly 4 digits' });
    const pinExists = await db.one(`SELECT 1 AS x FROM settings WHERE key = 'admin_pin'`);
    if (pinExists && !(await checkAdminPin(req))) {
      return res.status(403).json({ error: 'Enter the current Admin PIN to set a new one' });
    }
    updates.__new_pin = newPin;
  }

  await db.tx(async t => {
    for (const [k, v] of Object.entries(updates)) {
      if (k === 'pin') continue;
      const key = k === '__new_pin' ? 'admin_pin' : k;
      if (!/^[a-z0-9_]{1,60}$/.test(key)) continue;
      await t.run(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, String(v)]
      );
    }
  });
  res.json({ settings: await getSafeSettings() });
});

router.put('/tag', requireFeature('TAG_DESIGNER'), async (req, res) => {
  const t = req.body || {};
  const n = (v, d) => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? d : Number(v));
  const tagSettings = await db.one(
    `UPDATE tag_settings SET
       tag_width_mm = ?, tag_height_mm = ?, tail_length_mm = ?, barcode_count = ?,
       front_offset_x = ?, front_offset_y = ?, back_offset_x = ?, back_offset_y = ?, font_size_pt = ?,
       show_shop_name = ?, show_barcode = ?, show_item_code = ?, show_gross_wt = ?, show_net_wt = ?,
       show_purity = ?, show_va = ?, show_huid = ?, show_bis_logo = ?, updated_at = now()
     WHERE id = 1 RETURNING *`,
    [
      n(t.tag_width_mm, 50) || 50,
      n(t.tag_height_mm, 15) || 15,
      n(t.tail_length_mm, 30),
      Number(t.barcode_count) === 1 ? 1 : 2,
      n(t.front_offset_x, 0),
      n(t.front_offset_y, 0),
      n(t.back_offset_x, 0),
      n(t.back_offset_y, 0),
      n(t.font_size_pt, 7) || 7,
      t.show_shop_name ? 1 : 0,
      t.show_barcode ? 1 : 0,
      t.show_item_code ? 1 : 0,
      t.show_gross_wt ? 1 : 0,
      t.show_net_wt ? 1 : 0,
      t.show_purity ? 1 : 0,
      t.show_va ? 1 : 0,
      t.show_huid ? 1 : 0,
      t.show_bis_logo ? 1 : 0
    ]
  );
  res.json({ tagSettings });
});

router.post('/verify-pin', async (req, res) => {
  if (!(await checkAdminPin(req))) return res.status(403).json({ valid: false, error: 'Invalid 4-digit Admin PIN' });
  res.json({ valid: true });
});

module.exports = router;
