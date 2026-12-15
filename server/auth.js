const crypto = require('crypto');
const { promisify } = require('util');
const { db } = require('./db');
const config = require('./config');
const { FEATURE_KEYS } = require('./features');

const scrypt = promisify(crypto.scrypt);
const COOKIE_NAME = 'aj_session';

// ---------- Passwords (scrypt, no external dependency) ----------
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(password), Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function validatePassword(pw) {
  if (!pw || String(pw).length < 8) return 'Password must be at least 8 characters';
  return null;
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

// ---------- Sessions (httpOnly cookie, token stored hashed) ----------
async function createSession(res, userId, userAgent = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.run(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at, user_agent)
     VALUES (?, ?, now() + make_interval(hours => ?::int), ?)`,
    [sha256(token), userId, Math.round(config.sessionTtlHours), String(userAgent).slice(0, 200)]
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: config.sessionTtlHours * 3600 * 1000,
    path: '/'
  });
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

async function destroySession(req, res) {
  const token = readCookie(req, COOKIE_NAME);
  if (token) await db.run(`DELETE FROM user_sessions WHERE token_hash = ?`, [sha256(token)]);
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

async function featuresForRole(role) {
  if (role === 'ADMIN') return [...FEATURE_KEYS];
  const rows = await db.all(`SELECT feature_key FROM role_features WHERE role = ? AND enabled = true`, [role]);
  const enabled = new Set(rows.map(r => r.feature_key));
  return FEATURE_KEYS.filter(k => enabled.has(k));
}

// Attaches req.user (with .features) when a valid session cookie is present.
async function loadUser(req, res, next) {
  const token = readCookie(req, COOKIE_NAME);
  if (!token) return next();
  const user = await db.one(
    `SELECT u.id, u.username, u.full_name, u.role, u.must_change_password
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > now() AND u.is_active = true`,
    [sha256(token)]
  );
  if (user) {
    user.features = await featuresForRole(user.role);
    req.user = user;
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}

function hasFeature(user, key) {
  return Boolean(user && (user.role === 'ADMIN' || user.features.includes(key)));
}

// Allows the request if the user has ANY of the given features.
function requireFeature(...keys) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    if (keys.some(k => hasFeature(req.user, k))) return next();
    return res.status(403).json({ error: 'Your role does not have access to this feature' });
  };
}

// Same, but only for write requests (GET/HEAD stay open to any logged-in user).
function requireFeatureForWrites(...keys) {
  const check = requireFeature(...keys);
  return (req, res, next) => (req.method === 'GET' || req.method === 'HEAD' ? next() : check(req, res, next));
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Only an admin can do this' });
    next();
  };
}

// 4-digit admin PIN check (header x-admin-pin or body.pin), for retire / restore.
async function checkAdminPin(req) {
  const pin = req.headers['x-admin-pin'] || req.body?.pin || '';
  const row = await db.one(`SELECT value FROM settings WHERE key = 'admin_pin'`);
  if (!row || !row.value) return false;
  const a = Buffer.from(String(pin));
  const b = Buffer.from(String(row.value));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireAdminPin() {
  return async (req, res, next) => {
    if (await checkAdminPin(req)) return next();
    return res.status(403).json({ error: 'Invalid or missing 4-digit Admin PIN' });
  };
}

// ---------- Simple login throttling (per IP + username) ----------
const failures = new Map();
const MAX_FAILURES = 8;
const LOCK_MS = 15 * 60 * 1000;

function loginBlocked(key) {
  const f = failures.get(key);
  return Boolean(f && f.count >= MAX_FAILURES && Date.now() - f.last < LOCK_MS);
}
function recordFailure(key) {
  const f = failures.get(key) || { count: 0, last: 0 };
  if (Date.now() - f.last > LOCK_MS) f.count = 0;
  f.count += 1;
  f.last = Date.now();
  failures.set(key, f);
}
function clearFailures(key) {
  failures.delete(key);
}

// Create the first admin from env when no users exist yet.
async function ensureInitialAdmin(log = console.log) {
  const { c } = await db.one(`SELECT COUNT(*) AS c FROM users`);
  if (c > 0) return;
  const username = String(config.initialAdminUsername || 'admin').trim().toLowerCase();
  const password = config.initialAdminPassword;
  if (!password) {
    log('[auth] WARNING: no users exist and INITIAL_ADMIN_PASSWORD is not set - nobody can log in yet.');
    return;
  }
  await db.run(
    `INSERT INTO users (username, full_name, role, password_hash, must_change_password)
     VALUES (?, 'Administrator', 'ADMIN', ?, true)`,
    [username, await hashPassword(password)]
  );
  log(`[auth] created first admin user "${username}" (must change password at first login)`);
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  validatePassword,
  createSession,
  destroySession,
  featuresForRole,
  loadUser,
  requireAuth,
  requireFeature,
  requireFeatureForWrites,
  requireRole,
  requireAdminPin,
  checkAdminPin,
  hasFeature,
  loginBlocked,
  recordFailure,
  clearFailures,
  ensureInitialAdmin
};
