const express = require('express');
const { db } = require('../db');
const auth = require('../auth');
const config = require('../config');
const { FEATURES } = require('../features');

const router = express.Router();

router.post('/login', async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const key = `${req.ip}|${username}`;

  if (!username || !password) return res.status(400).json({ error: 'Enter username and password' });
  if (auth.loginBlocked(key)) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  }

  const user = await db.one(`SELECT * FROM users WHERE username = ?`, [username]);
  const ok = user && user.is_active && (await auth.verifyPassword(password, user.password_hash));
  if (!ok) {
    auth.recordFailure(key);
    return res.status(401).json({ error: 'Wrong username or password' });
  }

  auth.clearFailures(key);
  await db.run(`UPDATE users SET last_login_at = now() WHERE id = ?`, [user.id]);
  await db.run(`DELETE FROM user_sessions WHERE expires_at < now()`);
  await auth.createSession(res, user.id, req.headers['user-agent']);
  res.json({ ok: true });
});

router.post('/logout', async (req, res) => {
  await auth.destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', auth.requireAuth, (req, res) => {
  res.json({
    user: req.user,
    allFeatures: FEATURES,
    appEnv: config.appEnv
  });
});

router.post('/change-password', auth.requireAuth, async (req, res) => {
  const { current_password, new_password } = req.body || {};
  const row = await db.one(`SELECT password_hash FROM users WHERE id = ?`, [req.user.id]);
  if (!(await auth.verifyPassword(current_password || '', row.password_hash))) {
    return res.status(400).json({ error: 'Current password is wrong' });
  }
  const problem = auth.validatePassword(new_password);
  if (problem) return res.status(400).json({ error: problem });
  if (new_password === current_password) return res.status(400).json({ error: 'New password must be different' });

  await db.run(
    `UPDATE users SET password_hash = ?, must_change_password = false, updated_at = now() WHERE id = ?`,
    [await auth.hashPassword(new_password), req.user.id]
  );
  res.json({ ok: true });
});

module.exports = router;
