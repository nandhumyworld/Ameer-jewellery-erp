import * as XLSX from 'xlsx';

export function formatINR(value) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(num);
}

export function formatWt(value) {
  return `${(Number(value) || 0).toFixed(3)} g`;
}

export function getRateForMetal(metalType, settings = {}) {
  const m = String(metalType || '').toLowerCase();
  if (m.includes('24')) return Number(settings.rate_gold_24k) || 8110;
  if (m.includes('18')) return Number(settings.rate_gold_18k) || 6120;
  if (m.includes('silver')) return Number(settings.rate_silver) || 96;
  return Number(settings.rate_gold_916) || 7450;
}

export function buildWhatsAppUrl(phone, text) {
  const digits = String(phone || '').replace(/\D/g, '');
  const intl = digits.length === 10 ? `91${digits}` : digits;
  const base = intl ? `https://wa.me/${intl}` : `https://wa.me/`;
  return `${base}?text=${encodeURIComponent(text)}`;
}

export function exportSheetsToExcel(sheets, filename) {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const safeRows = rows && rows.length ? rows : [{ Info: 'No records' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}
