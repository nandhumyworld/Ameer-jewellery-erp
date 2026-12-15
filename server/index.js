const config = require('./config');
const { pool } = require('./db');
const { prepareDatabase } = require('./startup');
const { createApp } = require('./app');

async function main() {
  await prepareDatabase();
  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`\n================================================`);
    console.log(`  Ameer Jewellery ERP (${config.appEnv}) on 0.0.0.0:${config.port}`);
    console.log(`  Local: http://localhost:${config.port}`);
    console.log(`================================================\n`);
  });

  server.on('error', err => {
    console.error(`[server] cannot listen on port ${config.port}: ${err.message}`);
    process.exit(1);
  });

  const shutdown = signal => {
    console.log(`[server] ${signal} received, shutting down`);
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(err => {
  console.error('[server] failed to start:', err.message);
  process.exit(1);
});
