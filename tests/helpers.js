// Test harness: fresh schema in the local TEST database, app on a random port, cookie-aware client.
process.env.APP_ENV = 'test';
process.env.ENV_FILE = '__no_env_file__';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://ameer:ameer_local_dev@localhost:5433/ameer_erp_test';
process.env.INITIAL_ADMIN_USERNAME = 'admin';
process.env.INITIAL_ADMIN_PASSWORD = 'Admin#12345';
process.env.INITIAL_ADMIN_PIN = '4321';
process.env.SEED_DEMO = 'false';
process.env.ENABLE_LAN_PRINTING = 'false';

const { pool, db } = require('../server/db');
const { prepareDatabase } = require('../server/startup');
const { createApp } = require('../server/app');

async function startTestServer() {
  if (!/ameer_erp_test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to reset a non-test database');
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await prepareDatabase({ log: () => {} });
  const server = createApp().listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    db,
    client: () => makeClient(base),
    close: async () => {
      await new Promise(r => server.close(r));
      await pool.end();
    }
  };
}

function makeClient(base) {
  let cookie = '';
  const request = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
    return { status: res.status, data };
  };
  return {
    get: (p, h) => request('GET', p, undefined, h),
    post: (p, b, h) => request('POST', p, b ?? {}, h),
    put: (p, b, h) => request('PUT', p, b ?? {}, h),
    patch: (p, b, h) => request('PATCH', p, b ?? {}, h),
    del: (p, h) => request('DELETE', p, undefined, h),
    login: (username, password) => request('POST', '/api/auth/login', { username, password })
  };
}

module.exports = { startTestServer };
