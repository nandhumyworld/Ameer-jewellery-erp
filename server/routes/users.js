// User & role-permission management. Mounted behind requireRole('ADMIN').
const express = require('express');
const { db } = require('../db');
const auth = require('../auth');
const { FEATURES, FEATURE_KEYS, ROLES } = require('../features');

const router = express.Router();

const PUBLIC_COLS = `id, username, full_name, role, is_active, must_change_password, created_at, last_login_at`;

router.get('/', async (req, res) => {
  res.json(await db.all(`SELECT ${PUBLIC_COLS} FROM users ORDER BY role, username`));
});

router.post('/', async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const full_name = String(req.body?.full_name || '').trim();
  const role = String(req.body?.role || 'STAFF').toUpperCase();
  const password = String(req.body?.password || '');

  if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
    return res.status(400).json({ error: 'Username: 3-30 characters, letters/numbers/._- only' });
  }
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  const problem = auth.validatePassword(password);
  if (problem) return res.status(400).json({ error: problem });

  const exists = await db.one(`SELECT id FROM users WHERE username = ?`, [username]);
  if (exists) return res.status(409).json({ error: `Username "${username}" already exists` });

  const user = await db.one(
    `INSERT INTO users (username, full_name, role, password_hash, must_change_password)
     VALUES (?, ?, ?, ?, true) RETURNING ${PUBLIC_COLS}`,
    [username, full_name, role, await auth.hashPassword(password)]
  );
  res.status(201).json(user);
});

router.patch('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = await db.one(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'User not found' });

  const isSelf = existing.id === req.user.id;
  const role = req.body.role !== undefined ? String(req.body.role).toUpperCase() : existing.role;
  const is_active = req.body.is_active !== undefined ? Boolean(req.body.is_active) : existing.is_active;
  const full_name = req.body.full_name !== undefined ? String(req.body.full_name).trim() : existing.full_name;

  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (isSelf && (role !== 'ADMIN' || !is_active)) {
    return res.status(400).json({ error: 'You cannot remove your own admin access or deactivate yourself' });
  }
  if (existing.role === 'ADMIN' && (role !== 'ADMIN' || !is_active)) {
    const { c } = await db.one(`SELECT COUNT(*) AS c FROM users WHERE role = 'ADMIN' AND is_active = true AND id <> ?`, [id]);
    if (c === 0) return res.status(400).json({ error: 'At least one active admin must remain' });
  }

  let password_hash = existing.password_hash;
  let must_change_password = existing.must_change_password;
  if (req.body.new_password) {
    const problem = auth.validatePassword(req.body.new_password);
    if (problem) return res.status(400).json({ error: problem });
    password_hash = await auth.hashPassword(req.body.new_password);
    must_change_password = !isSelf;
  }

  const updated = await db.one(
    `UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ?, must_change_password = ?, updated_at = now()
      WHERE id = ? RETURNING ${PUBLIC_COLS}`,
    [full_name, role, is_active, password_hash, must_change_password, id]
  );

  // Log the user out everywhere if deactivated, role changed or password reset by admin
  if (!is_active || role !== existing.role || (req.body.new_password && !isSelf)) {
    await db.run(`DELETE FROM user_sessions WHERE user_id = ?`, [id]);
  }
  res.json(updated);
});

// ---------- Role feature switches ----------
router.get('/features', async (req, res) => {
  const rows = await db.all(`SELECT role, feature_key, enabled FROM role_features`);
  const matrix = { OWNER: {}, STAFF: {} };
  for (const r of rows) if (matrix[r.role]) matrix[r.role][r.feature_key] = r.enabled;
  res.json({ features: FEATURES, matrix });
});

router.put('/features', async (req, res) => {
  const role = String(req.body?.role || '').toUpperCase();
  const feature_key = String(req.body?.feature_key || '').toUpperCase();
  const enabled = Boolean(req.body?.enabled);
  if (!['OWNER', 'STAFF'].includes(role)) return res.status(400).json({ error: 'Only OWNER and STAFF features can be changed' });
  if (!FEATURE_KEYS.includes(feature_key)) return res.status(400).json({ error: 'Unknown feature' });

  await db.run(
    `INSERT INTO role_features (role, feature_key, enabled) VALUES (?, ?, ?)
     ON CONFLICT (role, feature_key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
    [role, feature_key, enabled]
  );
  res.json({ ok: true, role, feature_key, enabled });
});

module.exports = router;
