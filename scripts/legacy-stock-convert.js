#!/usr/bin/env node
// One-time conversion: old app stock export (.xlsx) -> Ameer ERP stock import template (.xlsx).
//
//   node scripts/legacy-stock-convert.js <legacy-export.xlsx> [output.xlsx]
//
// Carries the data AS-IS: tag number, item name, weights, purity and price are not corrected.
// (They will be fixed in the ERP by the shop; data rules come later.)
//   * Product Code    -> item_code (trimmed, upper case only)
//   * Category        -> category (upper case, must exist in the ERP category list)
//   * Metal Type      -> metal_type: gold_22k -> Gold (karat in purity: 916), silver -> Silver
//   * Purity          -> purity (exactly as written: 916, 925, 92.5, 75, 5, 7, 775 ...)
//   * Gross / Net     -> gross_wt, stone_wt = gross - net (so net stays as in the old app)
//   * Base Price      -> fixed_price
//   * Barcode         -> legacy_barcode (kept, not shown on screen)
//   * Product ID      -> legacy_id
//   * Group ID date   -> added_on
//   * Sold > 0 / Total Stock 0 -> status SOLD (tag reserved, cannot be billed)
// Output sheets: Stock_Import (upload this on the Excel page), Totals, Checks.
const path = require('path');
const fs = require('fs');

function loadXlsx() {
  for (const p of ['xlsx', path.join(__dirname, '..', 'client', 'node_modules', 'xlsx')]) {
    try { return require(p); } catch { /* try next */ }
  }
  throw new Error('xlsx module not found - run "npm --prefix client install" first');
}
const XLSX = loadXlsx();

const [, , src, outArg] = process.argv;
if (!src || !fs.existsSync(src)) {
  console.error('Usage: node scripts/legacy-stock-convert.js <legacy-export.xlsx> [output.xlsx]');
  process.exit(1);
}
const out = outArg || path.join(path.dirname(src), `Ameer_Stock_Import_${new Date().toISOString().slice(0, 10)}.xlsx`);

const wb = XLSX.readFile(src);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
const REQUIRED = ['Product Code', 'Product Name', 'Category', 'Metal Type', 'Purity', 'Gross Weight (g)', 'Net Weight (g)', 'Base Price', 'Barcode'];
const missing = REQUIRED.filter(c => rows.length && !(c in rows[0]));
if (missing.length) {
  console.error(`Not the old app's stock export - missing columns: ${missing.join(', ')}`);
  process.exit(1);
}

const txt = v => String(v ?? '').trim();
const num = v => (txt(v) === '' ? null : Number(txt(v)));
const METAL = { gold_22k: 'Gold', silver: 'Silver' };

const checks = [];
const note = (r, what) => checks.push({ Tag: txt(r['Product Code']), Name: txt(r['Product Name']), Note: what });
const seen = new Map();
const seenBarcode = new Map();

const converted = rows.map((r, i) => {
  const code = txt(r['Product Code']).toUpperCase();
  const gross = num(r['Gross Weight (g)']);
  const net = num(r['Net Weight (g)']);
  const price = num(r['Base Price']);
  const metalRaw = txt(r['Metal Type']);
  const sold = txt(r['Total Stock']) === '0' || (num(r.Sold) || 0) > 0;
  const added = (txt(r['Group ID']).match(/GRP-(\d{4})(\d{2})(\d{2})/) || []).slice(1).join('-');
  const barcode = txt(r.Barcode);

  if (!code) note(r, `Row ${i + 2}: no tag number - will be skipped by the import`);
  if (seen.has(code)) note(r, `Tag repeated (rows ${seen.get(code)} and ${i + 2}) - second one will be skipped`);
  seen.set(code, i + 2);
  if (barcode && seenBarcode.has(barcode)) note(r, `Barcode ${barcode} repeated - second one will be skipped`);
  seenBarcode.set(barcode, i + 2);
  if (gross == null && price == null) note(r, 'No weight and no price - will be skipped by the import');
  if (metalRaw && !METAL[metalRaw]) note(r, `Unknown metal "${metalRaw}" - copied as is`);
  if (gross != null && net != null && net > gross) note(r, `Net ${net} > gross ${gross} - stone set to 0`);
  if (sold) note(r, 'Sold in the old app - imported as SOLD (tag reserved)');
  if (price != null && gross != null && price === gross) note(r, `Fixed price ${price} equals the weight - billing will charge Rs ${price}; fix in the ERP`);

  const stone = gross != null && net != null && gross > net ? Number((gross - net).toFixed(3)) : 0;
  return {
    item_code: code,
    item_name: txt(r['Product Name']),
    category: txt(r.Category).toUpperCase().replace(/\s+/g, ' '),
    metal_type: METAL[metalRaw] || metalRaw,
    purity: txt(r.Purity),
    gross_wt: gross ?? '',
    stone_wt: stone,
    va_percent: num(r['Wastage Value']) ?? 0,
    making_charge: num(r['Making Charge Value']) ?? 0,
    fixed_price: price ?? '',
    huid: txt(r.HUID),
    tray_location: txt(r.Location).toUpperCase() || 'MAIN STORE',
    stock_type: 'RETAIL',
    quantity: 1,
    status: sold ? 'SOLD' : 'AVAILABLE',
    added_on: added,
    legacy_barcode: barcode,
    legacy_id: txt(r['Product ID'])
  };
});

// Totals to compare with the ERP after the load.
const totals = {};
for (const c of converted) {
  const k = `${c.category}|${c.metal_type}`;
  const t = totals[k] || (totals[k] = { Category: c.category, Metal: c.metal_type, Items: 0, Sold: 0, Gross_g: 0, Net_g: 0, Fixed_Price_Items: 0, Highest_Tag: '', _hi: -1 });
  t.Items++;
  if (c.status === 'SOLD') t.Sold++;
  t.Gross_g += Number(c.gross_wt) || 0;
  t.Net_g += Math.max(0, (Number(c.gross_wt) || 0) - c.stone_wt);
  if (c.fixed_price !== '') t.Fixed_Price_Items++;
  const m = c.item_code.match(/^([0-9]*[A-Z]+)-?(\d+)$/);
  if (m && Number(m[2]) > t._hi) { t._hi = Number(m[2]); t.Highest_Tag = c.item_code; }
}
const totalRows = Object.values(totals)
  .sort((a, b) => a.Metal.localeCompare(b.Metal) || a.Category.localeCompare(b.Category))
  .map(({ _hi, ...t }) => ({ ...t, Gross_g: Number(t.Gross_g.toFixed(3)), Net_g: Number(t.Net_g.toFixed(3)) }));
const base = [...totalRows];
const sum = (k, metal) => base.filter(t => !metal || t.Metal === metal).reduce((a, t) => a + t[k], 0);
totalRows.push({});
for (const metal of [...new Set(base.map(t => t.Metal))]) {
  totalRows.push({ Category: `TOTAL ${metal}`, Metal: metal, Items: sum('Items', metal), Sold: sum('Sold', metal),
    Gross_g: Number(sum('Gross_g', metal).toFixed(3)), Net_g: Number(sum('Net_g', metal).toFixed(3)), Fixed_Price_Items: sum('Fixed_Price_Items', metal) });
}
totalRows.push({ Category: 'TOTAL', Items: sum('Items'), Sold: sum('Sold'), Gross_g: Number(sum('Gross_g').toFixed(3)),
  Net_g: Number(sum('Net_g').toFixed(3)), Fixed_Price_Items: sum('Fixed_Price_Items') });

const outWb = XLSX.utils.book_new();
const sheet = XLSX.utils.json_to_sheet(converted);
// Keep text columns as text so Excel does not turn P050 / 1069xxxx / 2026-08-13 into numbers or dates.
const range = XLSX.utils.decode_range(sheet['!ref']);
const headers = Object.keys(converted[0] || {});
for (const col of ['item_code', 'purity', 'legacy_barcode', 'legacy_id', 'added_on']) {
  const c = headers.indexOf(col);
  for (let r = 1; r <= range.e.r; r++) {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })];
    if (cell) { cell.t = 's'; cell.v = String(cell.v); cell.z = '@'; }
  }
}
sheet['!cols'] = [10, 30, 16, 10, 7, 9, 8, 8, 8, 10, 8, 12, 8, 6, 10, 11, 12, 10].map(w => ({ wch: w }));
XLSX.utils.book_append_sheet(outWb, sheet, 'Stock_Import');
XLSX.utils.book_append_sheet(outWb, XLSX.utils.json_to_sheet(totalRows), 'Totals');
XLSX.utils.book_append_sheet(outWb, XLSX.utils.json_to_sheet(checks.length ? checks : [{ Note: 'Nothing to report' }]), 'Checks');
XLSX.writeFile(outWb, out);

const last = totalRows[totalRows.length - 1];
console.log(`Read ${rows.length} rows from ${path.basename(src)}`);
console.log(`Wrote ${converted.length} rows to ${out}`);
console.log(`Items ${last.Items} (sold ${last.Sold}), gross ${last.Gross_g} g, net ${last.Net_g} g, fixed-price ${last.Fixed_Price_Items}`);
for (const t of totalRows.filter(t => String(t.Category || '').startsWith('TOTAL '))) console.log(`  ${t.Category}: ${t.Items} items, ${t.Gross_g} g`);
console.log(`Categories: ${[...new Set(converted.map(c => c.category))].sort().join(', ')}`);
console.log(`Checks: ${checks.length} (see the Checks sheet)`);
