const config = require('./config');
const { db } = require('./db');
const { migrate } = require('./migrate');
const { ensureInitialAdmin } = require('./auth');
const { seedDemoIfEmpty } = require('./seed');

// Insert settings that don't exist yet. Never overwrites values changed in the app.
async function ensureSettings() {
  const defaults = [
    ['shop_name', config.shopName],
    ['rate_gold_916', '7450'],
    ['rate_gold_18k', '6120'],
    ['rate_gold_24k', '8110'],
    ['rate_silver', '96'],
    ['opening_cash_today', '0']
  ];
  if (/^\d{4}$/.test(String(config.initialAdminPin))) defaults.push(['admin_pin', String(config.initialAdminPin)]);
  for (const [k, v] of defaults) {
    await db.run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`, [k, v]);
  }
  const pin = await db.one(`SELECT value FROM settings WHERE key = 'admin_pin'`);
  if (!pin) console.log('[startup] WARNING: no admin PIN set (INITIAL_ADMIN_PIN) - retire/restore is locked until an admin sets one.');
}

async function prepareDatabase({ log = console.log } = {}) {
  await migrate({ log });
  await ensureSettings();
  await ensureInitialAdmin(log);
  if (config.seedDemo) {
    const r = await seedDemoIfEmpty();
    if (r.seeded) log(`[startup] demo data loaded (${r.count} stock items)`);
  }
}

module.exports = { prepareDatabase, ensureSettings };
