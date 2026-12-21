const express = require('express');
const os = require('os');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const { db } = require('./db');
const auth = require('./auth');

function getLanIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push({ interface: name, address: net.address });
    }
  }
  return ips;
}

function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Coolify's proxy (HTTPS, real client IP)
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  // Public: health check for Coolify / Docker
  app.get('/api/health', async (req, res) => {
    try {
      await db.one('SELECT 1 AS ok');
      res.json({ ok: true, env: config.appEnv });
    } catch (err) {
      res.status(503).json({ ok: false, error: 'database unavailable' });
    }
  });

  app.use('/api', auth.loadUser);
  app.use('/api/auth', require('./routes/auth'));

  // Everything below needs a logged-in user
  app.use('/api', auth.requireAuth);

  app.get('/api/system/network-info', (req, res) => {
    // LAN addresses only make sense when the server runs inside the shop
    const ips = config.appEnv === 'local' ? getLanIPs() : [];
    const hostPort = req.headers.host?.split(':')[1] || config.port;
    res.json({
      port: config.port,
      ips,
      urls: ips.map(i => `http://${i.address}:${hostPort}`),
      apiUrls: ips.map(i => `http://${i.address}:${config.port}`)
    });
  });

  app.use('/api/users', auth.requireRole('ADMIN'), require('./routes/users'));
  app.use('/api/stock', auth.requireFeatureForWrites('STOCK'), require('./routes/stock'));
  app.use('/api/settings', require('./routes/settings')); // per-route checks inside
  app.use('/api/billing', auth.requireFeature('BILLING'), require('./routes/billing'));
  app.use('/api/audit', auth.requireFeature('AUDIT'), require('./routes/audit'));
  app.use('/api/closing', auth.requireFeature('CLOSING'), require('./routes/closing'));
  app.use('/api/ledgers', auth.requireFeature('LEDGERS'), require('./routes/ledgers'));
  app.use('/api/excel', require('./routes/excel')); // per-route checks inside
  app.use('/api/admin', auth.requireFeature('RETIRE'), require('./routes/admin'));
  app.use('/api/tag-templates', auth.requireFeatureForWrites('TAG_DESIGNER'), require('./routes/tagTemplates'));
  app.use('/api/printers', auth.requireFeatureForWrites('PRINTERS'), require('./routes/printers'));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // Serve the built React frontend
  const distDir = path.join(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  // JSON errors for the API (Express 5 forwards rejected async handlers here)
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    if (err.code === '23505') return res.status(409).json({ error: 'This record already exists (duplicate value)' });
    if (err.code === '23514' || err.code === '22P02' || err.code === '22007' || err.code === '22008') {
      return res.status(400).json({ error: err.message });
    }
    console.error('[error]', req.method, req.originalUrl, err);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });

  return app;
}

module.exports = { createApp };
