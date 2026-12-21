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

export const METALS = ['Gold', 'Silver', 'Imitation'];
export const GOLD_PURITIES = ['916', '18K', '24K'];

// Bill rate per gram. Metal is Gold / Silver / Imitation; for gold the karat comes from purity
// (916 / 18K / 24K). Older rows still say "Gold 18K" in the metal, so that is read too.
// Imitation is never sold by weight (it always has a fixed price), so its rate is 0.
export function getRateForMetal(metalType, settings = {}, purity = '') {
  const m = String(metalType || '').toLowerCase();
  if (m.startsWith('imitation')) return 0;
  if (m.startsWith('silver')) return Number(settings.rate_silver) || 96;
  const k = `${m} ${String(purity || '').toLowerCase()}`;
  if (/24\s*k|\b999\b|\b995\b/.test(k)) return Number(settings.rate_gold_24k) || 8110;
  if (/18\s*k|\b750\b/.test(k)) return Number(settings.rate_gold_18k) || 6120;
  return Number(settings.rate_gold_916) || 7450;
}

// Purity text printed on a tag. Gold: its karat (purity, or an old-style "Gold 18K" metal name).
// Silver keeps printing 925 as before; which fields a tag shows moves to tag templates later.
export function purityLabel(item = {}) {
  const m = String(item.metal_type || '');
  if (/^silver/i.test(m)) return '925';
  if (/^imitation/i.test(m)) return '';
  const k = `${m} ${String(item.purity || '')}`;
  if (/24\s*k|\b999\b|\b995\b/i.test(k)) return '24K';
  if (/18\s*k|\b750\b/i.test(k)) return '18K';
  return '916';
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
