// Minimal, dependency-free migration runner.
// Applies db/migrations/NNN_name.sql in order, once each, recorded in schema_migrations.
// Rule: never edit a migration that has been applied on UAT/production - add a new file instead.
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'db', 'migrations');

async function migrate({ log = console.log } = {}) {
  const client = await pool.connect();
  try {
    // Only one app instance migrates at a time
    await client.query(`SELECT pg_advisory_lock(hashtext('ameer_erp_migrations'))`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const applied = new Set((await client.query(`SELECT name FROM schema_migrations`)).rows.map(r => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => /^\d+_.+\.sql$/.test(f)).sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      log(`[migrate] applying ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    try { await client.query(`SELECT pg_advisory_unlock(hashtext('ameer_erp_migrations'))`); } catch { /* ignore */ }
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate()
    .then(() => { console.log('[migrate] done'); return pool.end(); })
    .catch(err => { console.error(err.message); process.exit(1); });
}
