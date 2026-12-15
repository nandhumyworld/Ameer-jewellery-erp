const express = require('express');
const net = require('net');
const { db } = require('../db');
const config = require('../config');

const router = express.Router();

function getPrinterSettings() {
  return db.one(`SELECT * FROM printer_settings WHERE id = 1`);
}

// Only shop-network printer addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x) on raw print ports.
function isAllowedPrinterTarget(ip, port) {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || m.slice(1).some(o => Number(o) > 255)) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const privateLan = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  return privateLan && port >= 9100 && port <= 9109;
}

function sendRawTcp(host, port, buffer, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(new Error(`Connection timed out (${host}:${port})`)));
    socket.on('error', (err) => finish(new Error(`TCP Printer Error (${host}:${port}): ${err.message}`)));

    socket.connect(port, host, () => {
      socket.write(buffer, () => {
        socket.end();
        finish();
      });
    });
  });
}

function buildEscPosTestBuffer(printerName, shopName) {
  const ESC = '\x1B';
  const GS = '\x1D';
  const lines = [
    `${ESC}@`,
    `${ESC}a\x01`,
    `${ESC}E\x01${shopName}\n${ESC}E\x00`,
    `80mm Thermal Printer Test\n`,
    `------------------------------------------------\n`,
    `${ESC}a\x00`,
    `Printer : ${printerName}\n`,
    `Mode    : Wi-Fi / LAN TCP Raw (Port 9100)\n`,
    `Time    : ${new Date().toLocaleString()}\n`,
    `------------------------------------------------\n`,
    `${ESC}a\x01Status  : CONNECTED & READY\n\n\n\n`,
    `${GS}V\x01`
  ];
  return Buffer.from(lines.join(''), 'ascii');
}

function buildEscPosReceiptBuffer(mode, data, shopName) {
  const ESC = '\x1B';
  const GS = '\x1D';
  const padRight = (s, w) => String(s || '').slice(0, w).padEnd(w, ' ');
  const padLeft = (s, w) => String(s || '').slice(0, w).padStart(w, ' ');

  const out = [
    `${ESC}@`,
    `${ESC}a\x01`,
    `${ESC}E\x01${shopName}\n${ESC}E\x00`,
    mode === 'ADVANCE' ? `*** ORDER / ADVANCE RECEIPT ***\n` : `*** ESTIMATE BILL ***\n`,
    `------------------------------------------------\n`,
    `${ESC}a\x00`,
    `No   : ${data.bill_no || data.estimate_no || data.order_no || '-'}\n`,
    `Date : ${String(data.created_at || new Date().toLocaleString()).slice(0, 19)}\n`,
    `Cust : ${data.customer_name || 'Walk-in Customer'} ${data.customer_phone ? `(${data.customer_phone})` : ''}\n`,
    `------------------------------------------------\n`
  ];

  if (mode === 'ADVANCE') {
    out.push(`Metal    : ${data.metal_type}\n`);
    out.push(`Item     : ${data.item_description}\n`);
    out.push(`Est Wt   : ${Number(data.estimated_wt || 0).toFixed(3)} g\n`);
    out.push(`Delivery : ${data.delivery_date || 'TBA'}\n`);
    out.push(`------------------------------------------------\n`);
    out.push(`${ESC}E\x01ADVANCE PAID (${data.payment_mode}): Rs.${Number(data.advance_amount || 0).toFixed(2)}\n${ESC}E\x00`);
    out.push(data.is_rate_locked ? `Rate Locked @ Rs.${Number(data.locked_rate || 0).toFixed(2)}/g\n` : `Rate as on Delivery Date\n`);
  } else {
    out.push(`${padRight('Item', 24)}${padLeft('N.Wt', 10)}${padLeft('Amt', 14)}\n`);
    out.push(`------------------------------------------------\n`);
    for (const it of data.items || []) {
      const label = `${it.item_code || ''} ${it.item_name || ''}`.trim();
      out.push(`${padRight(label, 24)}${padLeft(Number(it.net_wt || 0).toFixed(3), 10)}${padLeft(Number(it.line_total || 0).toFixed(0), 14)}\n`);
      out.push(`  G:${Number(it.gross_wt || 0).toFixed(3)}g VA:${it.va_percent || 0}% MC:${Number(it.making_charge || 0).toFixed(0)}\n`);
    }
    out.push(`------------------------------------------------\n`);
    out.push(`${padRight('Subtotal', 34)}${padLeft(Number(data.subtotal || 0).toFixed(2), 14)}\n`);
    if (Number(data.discount) > 0) {
      out.push(`${padRight('Discount', 34)}${padLeft('-' + Number(data.discount).toFixed(2), 14)}\n`);
    }
    if (Number(data.old_gold_amount) > 0) {
      out.push(`${padRight('Old Gold Exchange Less', 34)}${padLeft('-' + Number(data.old_gold_amount).toFixed(2), 14)}\n`);
    }
    if (Number(data.advance_adjusted) > 0) {
      out.push(`${padRight('Advance Adjusted', 34)}${padLeft('-' + Number(data.advance_adjusted).toFixed(2), 14)}\n`);
    }
    const netPay = data.net_payable !== undefined ? data.net_payable : data.net_total;
    out.push(`${ESC}E\x01${padRight('NET PAYABLE', 34)}${padLeft('Rs.' + Number(netPay || 0).toFixed(2), 14)}\n${ESC}E\x00`);
    if (data.bill_no) {
      out.push(`------------------------------------------------\n`);
      out.push(`Cash: ${Number(data.pay_cash || 0).toFixed(0)} | UPI: ${Number(data.pay_upi || 0).toFixed(0)} | Card: ${Number(data.pay_card || 0).toFixed(0)}\n`);
      if (Number(data.credit_balance) > 0) {
        out.push(`Credit Balance: Rs.${Number(data.credit_balance).toFixed(2)}\n`);
      }
    }
  }

  out.push(`------------------------------------------------\n`);
  out.push(`${ESC}a\x01Thank you!\n\n\n\n`);
  out.push(`${GS}V\x01`);
  return Buffer.from(out.join(''), 'ascii');
}

router.get('/', async (req, res) => {
  res.json(await getPrinterSettings());
});

router.put('/:role', async (req, res) => {
  const { role } = req.params;
  const b = req.body || {};

  if (role === 'barcode') {
    await db.run(`
      UPDATE printer_settings SET
        barcode_printer_name = ?,
        barcode_connection = ?,
        barcode_lan_ip = ?,
        barcode_lan_port = ?,
        updated_at = now()
      WHERE id = 1
    `, [
      String(b.barcode_printer_name || 'TSC TE244').trim(),
      b.barcode_connection === 'LAN_RAW' ? 'LAN_RAW' : 'USB_DRIVER',
      String(b.barcode_lan_ip || '192.168.1.101').trim(),
      parseInt(b.barcode_lan_port, 10) || 9100
    ]);
  } else if (role === 'thermal') {
    const mode = ['USB', 'BLUETOOTH', 'LAN'].includes(b.thermal_mode) ? b.thermal_mode : 'USB';
    await db.run(`
      UPDATE printer_settings SET
        thermal_printer_name = ?,
        thermal_mode = ?,
        thermal_lan_ip = ?,
        thermal_lan_port = ?,
        thermal_bt_device = ?,
        thermal_paper_width = ?,
        updated_at = now()
      WHERE id = 1
    `, [
      String(b.thermal_printer_name || '80mm Thermal Receipt Printer').trim(),
      mode,
      String(b.thermal_lan_ip || '192.168.1.100').trim(),
      parseInt(b.thermal_lan_port, 10) || 9100,
      String(b.thermal_bt_device || '').trim(),
      parseInt(b.thermal_paper_width, 10) || 80
    ]);
  } else if (role === 'a4') {
    await db.run(`
      UPDATE printer_settings SET
        a4_printer_name = ?,
        a4_paper_size = ?,
        a4_orientation = ?,
        a4_copies = ?,
        updated_at = now()
      WHERE id = 1
    `, [
      String(b.a4_printer_name || 'A4 Laser / Inkjet Printer').trim(),
      b.a4_paper_size === 'A5' ? 'A5' : 'A4',
      b.a4_orientation === 'landscape' ? 'landscape' : 'portrait',
      Math.max(1, Math.min(5, parseInt(b.a4_copies, 10) || 1))
    ]);
  } else {
    return res.status(400).json({ error: 'Invalid printer role' });
  }

  res.json(await getPrinterSettings());
});

router.post('/thermal/tcp-print', async (req, res) => {
  if (!config.enableLanPrinting) {
    return res.status(400).json({ error: 'LAN printing from the server is turned off on this installation (the cloud server cannot reach printers in the shop). Use USB / system print or Bluetooth instead.' });
  }
  try {
    const cfg = await getPrinterSettings();
    const { ip, port, mode = 'TEST', data = {} } = req.body || {};
    const targetIp = String(ip || cfg.thermal_lan_ip || '').trim();
    const targetPort = parseInt(port || cfg.thermal_lan_port, 10) || 9100;

    if (!targetIp) {
      return res.status(400).json({ error: 'Thermal Printer LAN IP address is required' });
    }
    if (!isAllowedPrinterTarget(targetIp, targetPort)) {
      return res.status(400).json({ error: 'Printer address must be a shop-network IP (192.168.x.x / 10.x.x.x / 172.16-31.x.x) on port 9100-9109' });
    }

    const shop = await db.one(`SELECT value FROM settings WHERE key = 'shop_name'`);
    const shopName = shop?.value || 'AMEER JEWELLERY';
    const buf = mode === 'TEST'
      ? buildEscPosTestBuffer(cfg.thermal_printer_name, shopName)
      : buildEscPosReceiptBuffer(mode, data, shopName);

    await sendRawTcp(targetIp, targetPort, buf);
    res.json({ ok: true, message: `Sent ${mode} print job to ${targetIp}:${targetPort}` });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
