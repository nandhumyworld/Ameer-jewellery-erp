import { purityLabel } from './format';
import { getShopName } from './shop';

// Item fields a box on a tag can show. Keep in step with server/routes/tagTemplates.js FIELDS.
export const FIELDS = [
  { key: 'item_code', label: 'Tag number' },
  { key: 'item_name', label: 'Item name' },
  { key: 'category', label: 'Category' },
  { key: 'metal_type', label: 'Metal' },
  { key: 'purity', label: 'Purity (916 / 18K / 925)' },
  { key: 'gross_wt', label: 'Gross weight', decimals: 3 },
  { key: 'net_wt', label: 'Net weight', decimals: 3 },
  { key: 'stone_wt', label: 'Stone weight', decimals: 3 },
  { key: 'va_percent', label: 'VA %' },
  { key: 'making_charge', label: 'Making charge (₹)', money: true },
  { key: 'fixed_price', label: 'Price / MRP (₹)', money: true },
  { key: 'sale_rate_per_gram', label: 'Rate per gram (₹)', money: true },
  { key: 'huid', label: 'HUID' },
  { key: 'tray_location', label: 'Tray' },
  { key: 'shop_name', label: 'Shop name' }
];
export const fieldInfo = key => FIELDS.find(f => f.key === key) || { key, label: key };

export const METAL_OPTIONS = [
  { value: 'ALL', label: 'Any metal' },
  { value: 'Gold', label: 'Gold' },
  { value: 'Silver', label: 'Silver' },
  { value: 'Imitation', label: 'Imitation' }
];

export const SAMPLE_ITEMS = {
  Gold: { item_code: 'R9083', item_name: 'LADIES RING', category: 'RING 916', metal_type: 'Gold', purity: '916', gross_wt: 4.02, stone_wt: 0.12, net_wt: 3.9, va_percent: 12, making_charge: 0, fixed_price: null, huid: 'A9K2M1', tray_location: 'TRAY-A1' },
  Silver: { item_code: 'K012', item_name: 'KADA', category: 'KADA', metal_type: 'Silver', purity: '', gross_wt: 25.5, stone_wt: 0, net_wt: 25.5, va_percent: 10, making_charge: 0, fixed_price: null, huid: '', tray_location: 'SILVER TRAY' },
  Imitation: { item_code: 'IR001', item_name: 'RING 92.50', category: 'IMITATION RING', metal_type: 'Imitation', purity: '', gross_wt: 0, stone_wt: 0, net_wt: 0, va_percent: 0, making_charge: 0, fixed_price: 1100, huid: '', tray_location: 'IMITATION' }
};
export const sampleFor = metal => SAMPLE_ITEMS[metal] || SAMPLE_ITEMS.Gold;

// The template to use for an item: that metal's default, else any of that metal, else an "any metal" one.
export function pickTemplate(templates, metal) {
  const m = String(metal || '').startsWith('Gold') ? 'Gold' : metal;
  return templates.find(t => t.metal_type === m && t.is_default)
    || templates.find(t => t.metal_type === m)
    || templates.find(t => t.metal_type === 'ALL' && t.is_default)
    || templates.find(t => t.metal_type === 'ALL')
    || templates[0]
    || null;
}

const blank = v => v === null || v === undefined || v === '';

// The text a "field" box prints for an item. Blank values print nothing (no prefix either).
export function fieldText(el, item) {
  const info = fieldInfo(el.field);
  let raw;
  if (el.field === 'shop_name') raw = getShopName();
  else if (el.field === 'purity') raw = purityLabel(item);
  else raw = item?.[el.field];
  if (blank(raw)) return '';
  let v;
  const dec = el.decimals === undefined || el.decimals === null || el.decimals === '' ? info.decimals : Number(el.decimals);
  if (info.money) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '';
    v = n.toLocaleString('en-IN', {
      minimumFractionDigits: dec ?? (Number.isInteger(n) ? 0 : 2),
      maximumFractionDigits: dec ?? 2
    });
  } else if (dec !== undefined && Number.isFinite(Number(raw)) && ['gross_wt', 'net_wt', 'stone_wt', 'va_percent'].includes(el.field)) {
    v = Number(raw).toFixed(dec);
  } else {
    v = String(raw);
  }
  return `${el.prefix || ''}${v}${el.suffix || ''}`;
}

// CODE128 is about 11 modules per character plus start/check/stop. A printer at 203 dpi prints dots
// of 0.125 mm; bars thinner than ~2 dots (0.25 mm) may not scan.
export function barcodeModuleMm(widthMm, code) {
  const modules = 11 * (String(code || 'R0000').length + 3) + 2;
  return widthMm / modules;
}

export const newTemplate = () => ({
  id: null,
  name: '',
  metal_type: 'ALL',
  width_mm: 80,
  height_mm: 11,
  tail_mm: 30,
  tail_side: 'RIGHT',
  offset_x_mm: 0,
  offset_y_mm: 0,
  is_default: false,
  elements: [
    { type: 'field', field: 'item_name', x: 0.8, y: 0.5, w: 23.6, h: 3, font_pt: 7, bold: true, align: 'left', prefix: '', suffix: '' },
    { type: 'barcode', field: 'item_code', x: 0.8, y: 6.6, w: 15, h: 3.9 },
    { type: 'field', field: 'item_code', x: 16, y: 7.4, w: 8.4, h: 2.6, font_pt: 6, bold: true, align: 'right', prefix: '', suffix: '' }
  ]
});
