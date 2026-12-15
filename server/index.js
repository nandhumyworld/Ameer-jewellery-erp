const express = require('express');
const cors = require('cors');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { initDb } = require('./db');
const { seedIfEmpty } = require('./seed');

const stockRouter = require('./routes/stock');
const settingsRouter = require('./routes/settings');
const billingRouter = require('./routes/billing');
const auditRouter = require('./routes/audit');
const closingRouter = require('./routes/closing');
const ledgersRouter = require('./routes/ledgers');
const excelRouter = require('./routes/excel');
const adminRouter = require('./routes/admin');
const printersRouter = require('./routes/printers');

initDb();
seedIfEmpty();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '15mb' }));

function getLanIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push({ interface: name, address: net.address });
      }
    }
  }
  return ips;
}

app.get('/api/system/network-info', (req, res) => {
  const ips = getLanIPs();
  const hostPort = req.headers.host?.split(':')[1] || PORT;
  res.json({
    port: Number(PORT),
    ips,
    urls: ips.map(i => `http://${i.address}:${hostPort}`),
    apiUrls: ips.map(i => `http://${i.address}:${PORT}`)
  });
});

app.use('/api/stock', stockRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/billing', billingRouter);
app.use('/api/audit', auditRouter);
app.use('/api/closing', closingRouter);
app.use('/api/ledgers', ledgersRouter);
app.use('/api/excel', excelRouter);
app.use('/api/admin', adminRouter);
app.use('/api/printers', printersRouter);

// Serve built React frontend in production if client/dist exists
const distDir = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIPs();
  console.log(`\n================================================`);
  console.log(`  AURUM JEWEL POS Server Running (0.0.0.0:${PORT})`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const ip of ips) {
    console.log(`  LAN (${ip.interface}): http://${ip.address}:${PORT}`);
  }
  console.log(`================================================\n`);
});
