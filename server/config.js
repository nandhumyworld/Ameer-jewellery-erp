const path = require('path');
const fs = require('fs');

// Load .env.local for local development (Coolify injects real env vars directly).
const envFile = process.env.ENV_FILE || path.join(__dirname, '..', '.env.local');
if (fs.existsSync(envFile)) {
  require('dotenv').config({ path: envFile });
}

const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

const config = {
  appEnv: process.env.APP_ENV || 'local',
  port: Number(process.env.PORT) || 3001,
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: bool(process.env.DATABASE_SSL, false),
  shopName: process.env.SHOP_NAME || 'AMEER JEWELLERY',
  initialAdminUsername: process.env.INITIAL_ADMIN_USERNAME || 'admin',
  initialAdminPassword: process.env.INITIAL_ADMIN_PASSWORD || '',
  initialAdminPin: process.env.INITIAL_ADMIN_PIN || '',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS) || 12,
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  enableLanPrinting: bool(process.env.ENABLE_LAN_PRINTING, false),
  seedDemo: bool(process.env.SEED_DEMO, false),
  timeZone: 'Asia/Kolkata'
};

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env.local (local) or set it in Coolify.');
}

module.exports = config;
