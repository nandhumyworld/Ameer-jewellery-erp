const { Pool, types } = require('pg');
const config = require('./config');

// ---- Type parsing: keep the JSON shape the frontend already expects ----
// NUMERIC -> JS number (money/weights are NUMERIC in Postgres, exact in the DB)
types.setTypeParser(1700, v => (v === null ? null : parseFloat(v)));
// BIGINT (COUNT/SUM of integers) -> JS number
types.setTypeParser(20, v => (v === null ? null : parseInt(v, 10)));
// timestamptz / timestamp -> "YYYY-MM-DD HH:MM:SS" in IST (session time zone), like the old SQLite text
types.setTypeParser(1184, v => (v === null ? null : String(v).slice(0, 19)));
types.setTypeParser(1114, v => (v === null ? null : String(v).slice(0, 19)));
// date -> "YYYY-MM-DD" string (never a JS Date shifted by time zone)
types.setTypeParser(1082, v => v);

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  options: `-c timezone=${config.timeZone}`
});

pool.on('error', err => {
  console.error('[db] idle client error:', err.message);
});

// Convert SQLite-style "?" placeholders to Postgres "$1, $2, ..." so queries stay readable.
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function makeApi(runner) {
  const query = (sql, params = []) => runner.query(toPg(sql), params);
  return {
    query,
    all: async (sql, params = []) => (await query(sql, params)).rows,
    one: async (sql, params = []) => (await query(sql, params)).rows[0] || null,
    run: async (sql, params = []) => {
      const r = await query(sql, params);
      return { changes: r.rowCount, rows: r.rows };
    }
  };
}

const db = makeApi(pool);

// Run fn inside one transaction on one client. fn receives the same API as db.
db.tx = async fn => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(makeApi(client));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
};

// Serialize number generation (bill no, order no...) across concurrent requests.
db.lock = (t, key) => t.query(`SELECT pg_advisory_xact_lock(hashtext(?))`, [key]);

// Today's date in shop time (IST), as YYYY-MM-DD.
function todayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

module.exports = { db, pool, todayIST };
