import { api } from './api';
import { getShopName } from './shop';

const BT_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2'
];

export function buildEscPosBytes(mode, data = {}, printerName = '80mm Thermal Printer') {
  const ESC = '\x1B';
  const GS = '\x1D';
  const padRight = (s, w) => String(s || '').slice(0, w).padEnd(w, ' ');
  const padLeft = (s, w) => String(s || '').slice(0, w).padStart(w, ' ');

  let text = '';
  if (mode === 'TEST') {
    text = [
      `${ESC}@`,
      `${ESC}a\x01`,
      `${ESC}E\x01${getShopName()}\n${ESC}E\x00`,
      `80mm Bluetooth Thermal Test\n`,
      `------------------------------------------------\n`,
      `${ESC}a\x00`,
      `Printer : ${printerName}\n`,
      `Time    : ${new Date().toLocaleString()}\n`,
      `------------------------------------------------\n`,
      `${ESC}a\x01Status  : BLUETOOTH CONNECTED\n\n\n\n`,
      `${GS}V\x01`
    ].join('');
  } else {
    const out = [
      `${ESC}@`,
      `${ESC}a\x01`,
      `${ESC}E\x01${getShopName()}\n${ESC}E\x00`,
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
    text = out.join('');
  }

  return new TextEncoder().encode(text);
}

export async function printViaBluetooth(mode, data, printerSettings = {}) {
  if (!navigator.bluetooth) {
    throw new Error('Web Bluetooth is not supported in this browser (requires Chrome/Edge over localhost or HTTPS). Use USB/System Driver or Wi-Fi LAN IP instead.');
  }

  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: BT_SERVICE_UUIDS
  });

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  let writableChar = null;

  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    for (const ch of chars) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) {
        writableChar = ch;
        break;
      }
    }
    if (writableChar) break;
  }

  if (!writableChar) {
    throw new Error(`Connected to "${device.name || 'Bluetooth Device'}", but no writable printer characteristic was found.`);
  }

  const bytes = buildEscPosBytes(mode, data, printerSettings.thermal_printer_name || device.name);
  const chunkSize = 128;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.slice(i, i + chunkSize);
    if (writableChar.properties.writeWithoutResponse) {
      await writableChar.writeValueWithoutResponse(chunk);
    } else {
      await writableChar.writeValue(chunk);
    }
  }

  return { deviceName: device.name || 'Bluetooth Thermal Printer' };
}

export async function dispatchThermalPrint(mode, data, printerSettings = {}) {
  const connMode = printerSettings.thermal_mode || 'USB';
  if (connMode === 'LAN') {
    return api.post('/api/printers/thermal/tcp-print', {
      ip: printerSettings.thermal_lan_ip,
      port: printerSettings.thermal_lan_port,
      mode,
      data
    });
  }
  if (connMode === 'BLUETOOTH') {
    return printViaBluetooth(mode, data, printerSettings);
  }
  // USB / System Driver
  window.print();
  return { ok: true, mode: 'USB' };
}
