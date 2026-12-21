import { useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, Download, FileSpreadsheet, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { todayLocal } from '../lib/shop';
import { exportSheetsToExcel } from '../lib/format';

const TARGET_FIELDS = [
  { key: 'item_code', label: 'Item Code *', aliases: ['code', 'item_code', 'sku'] },
  { key: 'item_name', label: 'Item Name *', aliases: ['name', 'item_name', 'title'] },
  { key: 'category', label: 'Category *', aliases: ['category', 'cat'] },
  { key: 'metal_type', label: 'Metal Type', aliases: ['metal', 'metal_type'] },
  { key: 'purity', label: 'Purity', aliases: ['purity', 'touch'] },
  { key: 'gross_wt', label: 'Gross Wt (g) *', aliases: ['gross', 'gross_wt', 'gwt'] },
  { key: 'stone_wt', label: 'Stone Wt (g)', aliases: ['stone', 'stone_wt', 'swt'] },
  { key: 'va_percent', label: 'VA %', aliases: ['va', 'va_percent', 'wastage'] },
  { key: 'making_charge', label: 'Making Charge', aliases: ['making', 'making_charge', 'mc'] },
  { key: 'fixed_price', label: 'Fixed Price (₹)', aliases: ['fixed_price', 'fixed', 'price'] },
  { key: 'huid', label: 'HUID', aliases: ['huid', 'hallmark'] },
  { key: 'tray_location', label: 'Tray Location', aliases: ['tray', 'tray_location', 'location'] },
  { key: 'stock_type', label: 'Stock Type (RETAIL/BULK)', aliases: ['stock_type', 'mode'] },
  { key: 'quantity', label: 'Quantity', aliases: ['qty', 'quantity', 'pcs'] },
  { key: 'status', label: 'Status (AVAILABLE/SOLD)', aliases: ['status'] },
  { key: 'added_on', label: 'Added On (YYYY-MM-DD)', aliases: ['added_on', 'added'] },
  { key: 'legacy_barcode', label: 'Legacy Barcode (hidden)', aliases: ['legacy_barcode', 'barcode'] },
  { key: 'legacy_id', label: 'Legacy ID (hidden)', aliases: ['legacy_id'] }
];
// Columns read as displayed text so leading zeros survive (e.g. "00123", "P050").
const TEXT_FIELDS = ['item_code', 'legacy_barcode', 'legacy_id', 'purity', 'added_on'];

// Columns the "Update existing items" upload understands (same names as "Export for editing").
const UPDATE_KEYS = ['item_code', 'row_version', 'item_name', 'category', 'metal_type', 'purity', 'gross_wt', 'stone_wt',
  'va_percent', 'making_charge', 'fixed_price', 'huid', 'tray_location', 'status', 'quantity', 'lot_check'];
const UPDATE_TEXT_KEYS = ['item_code', 'purity', 'huid', 'item_name', 'category', 'metal_type', 'tray_location', 'status', 'lot_check'];
const RESULT_STYLE = {
  WILL_CHANGE: ['Will change', 'text-amber-800 bg-amber-50'],
  UPDATED: ['Updated', 'text-emerald-800 bg-emerald-50'],
  NO_CHANGE: ['No change', 'text-stone-500'],
  NOT_FOUND: ['Tag not in system', 'text-red-700 bg-red-50'],
  LOCKED: ['Locked', 'text-red-700 bg-red-50'],
  STALE: ['Changed since export', 'text-purple-800 bg-purple-50'],
  ERROR: ['Rejected', 'text-red-700 bg-red-50']
};

function UpdateExistingItems() {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setPreview(null);
    setDone(null);
    setFileName(file.name);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames.includes('Edit_Stock') ? 'Edit_Stock' : wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const text = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
    if (!raw.length) {
      setError('The file has no rows.');
      return;
    }
    const headers = Object.keys(raw[0]);
    if (!headers.includes('item_code') || !headers.includes('row_version')) {
      setError('This is not an "Export for editing" file: the item_code and row_version columns are missing. Export from the Stock page first.');
      return;
    }
    const keys = UPDATE_KEYS.filter(k => headers.includes(k));
    const parsed = raw.map((r, i) => {
      const out = { _rowNum: i + 2 };
      for (const k of keys) out[k] = UPDATE_TEXT_KEYS.includes(k) ? String(text[i]?.[k] ?? r[k]).trim() : r[k];
      return out;
    });
    setRows(parsed);
    setBusy(true);
    try {
      setPreview(await api.post('/api/excel/update', { rows: parsed, dryRun: true }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/api/excel/update', { rows, dryRun: false });
      setDone(res);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const report = done || preview;
  const shown = report ? report.rows.filter(r => showAll || r.result !== 'NO_CHANGE') : [];
  const downloadReport = () => {
    exportSheetsToExcel([{
      name: 'Update_Report',
      rows: report.rows.map(r => ({
        Row: r.row,
        Tag: r.item_code,
        Result: (RESULT_STYLE[r.result] || [r.result])[0],
        Details: r.reason || (r.changes || []).map(c => `${c.label}: ${c.from || '(blank)'} -> ${c.to || '(blank)'}`).join('; ')
      }))
    }], `Ameer_Stock_Update_Report_${todayLocal()}.xlsx`);
  };

  return (
    <div className="bg-white p-5 rounded-xl border border-stone-200 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
        <div>
          <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2"><RefreshCw className="w-4 h-4 text-amber-700" /> Update existing items from Excel</h3>
          <p className="text-xs text-stone-500">
            Stock page → filter → <strong>Export for editing</strong> → change cells in Excel → upload here. You see every change before it is saved.
            Tags not in the system are never created, and items are never removed.
          </p>
        </div>
        <label className="px-4 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
          <Upload className="w-3.5 h-3.5" /> {busy ? 'Checking...' : 'Choose edited file'}
          <input type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" disabled={busy} />
        </label>
      </div>

      {error && <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">{error}</div>}

      {report && (
        <div className="space-y-3">
          <div className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${done ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="space-x-3">
              <strong>{done ? 'Saved' : 'Preview'} · {fileName}</strong>
              <span>{done ? 'Updated' : 'Will change'}: <strong>{report.counts.changed}</strong></span>
              <span>No change: {report.counts.unchanged}</span>
              <span className="text-purple-800">Changed since export: {report.counts.stale}</span>
              <span className="text-red-700">Not found: {report.counts.notFound} · Locked: {report.counts.locked} · Rejected: {report.counts.errors}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} /> Show unchanged rows</label>
              <button onClick={downloadReport} className="px-2.5 py-1 bg-white border border-stone-300 rounded font-semibold cursor-pointer">Download report</button>
              {!done && (
                <button
                  onClick={handleConfirm}
                  disabled={busy || report.counts.changed === 0}
                  className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold rounded-lg cursor-pointer"
                >
                  {busy ? 'Saving...' : `Save ${report.counts.changed} changed item(s)`}
                </button>
              )}
            </div>
          </div>
          {!done && report.counts.changed > 0 && (
            <p className="text-[11px] text-stone-500">Only the cells shown below are saved. Rows marked in red or purple are skipped; fix them and upload again.</p>
          )}
          <div className="max-h-96 overflow-y-auto border border-stone-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-stone-50 text-stone-500 border-b sticky top-0">
                <tr>
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Tag</th>
                  <th className="px-3 py-2">Result</th>
                  <th className="px-3 py-2">Changes / reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {shown.map(r => {
                  const [txt, cls] = RESULT_STYLE[r.result] || [r.result, ''];
                  return (
                    <tr key={`${r.row}-${r.item_code}`}>
                      <td className="px-3 py-1.5 text-stone-500">{r.row}</td>
                      <td className="px-3 py-1.5 font-mono font-bold">{r.item_code}</td>
                      <td className="px-3 py-1.5"><span className={`px-1.5 py-0.5 rounded font-semibold ${cls}`}>{txt}</span></td>
                      <td className="px-3 py-1.5">
                        {r.reason || (r.changes || []).map(c => (
                          <span key={c.field} className="mr-3 inline-block">
                            {c.label}: <span className="line-through text-stone-400">{c.from || '(blank)'}</span> → <strong>{c.to || '(blank)'}</strong>
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr><td colSpan={4} className="px-3 py-6 text-center text-stone-400">Nothing changed in this file.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ExcelPage({ user }) {
  const canEdit = user?.role === 'ADMIN' || (user?.features || []).includes('STOCK_EDIT');
  const [rawHeaders, setRawHeaders] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const [importResult, setImportResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportResult(null);

    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const json = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
    // Same rows as displayed text, so tag numbers keep leading zeros (e.g. "00123", not 123)
    const jsonText = XLSX.utils.sheet_to_json(firstSheet, { defval: '', raw: false });

    if (!json.length) return;
    const headers = Object.keys(json[0]);
    setRawHeaders(headers);
    setRawRows(json.map((r, i) => ({ ...r, __text: jsonText[i] || {} })));

    // Smart auto-mapping: exact column names first, then aliases. A column is used only once.
    const autoMap = {};
    const used = new Set();
    const norm = h => h.toLowerCase().trim().replace(/\s+/g, '_');
    for (const tf of TARGET_FIELDS) {
      const match = headers.find(h => !used.has(h) && norm(h) === tf.key);
      if (match) { autoMap[tf.key] = match; used.add(match); }
    }
    for (const tf of TARGET_FIELDS) {
      if (autoMap[tf.key]) continue;
      const match = headers.find(h => !used.has(h) && tf.aliases.some(a => norm(h).includes(a)));
      if (match) { autoMap[tf.key] = match; used.add(match); }
    }
    setMapping(autoMap);
  };

  const downloadSampleTemplate = () => {
    exportSheetsToExcel(
      [
        {
          name: 'Stock_Template',
          rows: [
            {
              item_code: 'SAMPLE-1', item_name: 'SAMPLE ROW - delete before import', category: 'RING 916', metal_type: 'Gold', purity: '916',
              gross_wt: 3.25, stone_wt: 0, va_percent: 12, making_charge: 0, fixed_price: '', huid: 'X9K4P2',
              tray_location: 'MAIN STORE', stock_type: 'RETAIL', quantity: 1, status: 'AVAILABLE', added_on: '2026-12-20',
              legacy_barcode: '', legacy_id: ''
            },
            {
              item_code: 'SAMPLE-2', item_name: 'SAMPLE ROW - delete before import', category: 'PAYALS', metal_type: 'Silver', purity: '75',
              gross_wt: 42.5, stone_wt: 0, va_percent: 0, making_charge: 0, fixed_price: '', huid: '',
              tray_location: 'MAIN STORE', stock_type: 'RETAIL', quantity: 1, status: 'AVAILABLE', added_on: '',
              legacy_barcode: '', legacy_id: ''
            },
            {
              item_code: 'SAMPLE-3', item_name: 'SAMPLE ROW (fixed price) - delete before import', category: '92.50 RING', metal_type: 'Silver', purity: '925',
              gross_wt: 2.1, stone_wt: 0, va_percent: 0, making_charge: 0, fixed_price: 1100, huid: '',
              tray_location: 'MAIN STORE', stock_type: 'RETAIL', quantity: 1, status: 'AVAILABLE', added_on: '',
              legacy_barcode: '', legacy_id: ''
            }
          ]
        }
      ],
      'Ameer_ERP_Stock_Import_Template.xlsx'
    );
  };

  const mappedPreview = rawRows.map((row, idx) => {
    const mapped = {};
    for (const tf of TARGET_FIELDS) {
      const srcCol = mapping[tf.key];
      mapped[tf.key] = srcCol ? (TEXT_FIELDS.includes(tf.key) ? String(row.__text?.[srcCol] ?? row[srcCol]).trim() : row[srcCol]) : '';
    }
    const gross = parseFloat(mapped.gross_wt) || 0;
    const stone = parseFloat(mapped.stone_wt) || 0;
    const fixed = parseFloat(mapped.fixed_price) || 0;
    const valid = Boolean(String(mapped.item_code).trim() && String(mapped.item_name).trim() && String(mapped.category).trim() && (gross > 0 || fixed > 0));
    return {
      ...mapped,
      _rowNum: idx + 1,
      _netWt: Math.max(0, gross - stone).toFixed(3),
      _valid: valid
    };
  });

  const validCount = mappedPreview.filter(r => r._valid).length;

  const handleCommitImport = async () => {
    const validRows = mappedPreview.filter(r => r._valid);
    if (!validRows.length) return;
    setBusy(true);
    try {
      const res = await api.post('/api/excel/import', { rows: validRows });
      setImportResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (type) => {
    const data = await api.get(`/api/excel/export-data?type=${type}`);
    const dateStr = todayLocal();
    if (type === 'stock') {
      exportSheetsToExcel([{ name: 'Stock', rows: data.stock }], `Ameer_Stock_${dateStr}.xlsx`);
    } else if (type === 'gstr1') {
      exportSheetsToExcel([{ name: 'Estimate_Sales', rows: data.gstr1 }], `Ameer_Estimate_Sales_${dateStr}.xlsx`);
    } else {
      exportSheetsToExcel(
        [
          { name: 'Stock', rows: data.stock },
          { name: 'Bills', rows: data.bills },
          { name: 'Bill_Items', rows: data.bill_items },
          { name: 'Old_Gold', rows: data.old_gold },
          { name: 'Orders', rows: data.orders },
          { name: 'Estimates', rows: data.estimates },
          { name: 'Karigar_Ledger', rows: data.karigar_txns },
          { name: 'Cash_Book', rows: data.cash_book }
        ],
        `Ameer_ERP_Full_Backup_${dateStr}.xlsx`
      );
    }
  };

  return (
    <div className="space-y-5">
      {/* 1-Click Exports */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-sm text-stone-900 flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-amber-700" />
            1-Click Excel Exports & Estimate Sales Register
          </h2>
          <p className="text-xs text-stone-500">Download clean .xlsx spreadsheets directly from the database.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => handleExport('stock')}
            className="px-3.5 py-2 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Stock (.xlsx)
          </button>
          <button
            onClick={() => handleExport('gstr1')}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Estimate Sales (.xlsx)
          </button>
          <button
            onClick={() => handleExport('full')}
            className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Full Database Backup (.xlsx)
          </button>
        </div>
      </div>

      {canEdit && <UpdateExistingItems />}

      {/* Unified Excel Import */}
      <div className="bg-white p-5 rounded-xl border border-stone-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
          <div>
            <h3 className="font-bold text-sm text-stone-900">Import NEW Stock from Excel (.xlsx / .csv)</h3>
            <p className="text-xs text-stone-500">Upload your spreadsheet, verify column mapping, preview validation, and import.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={downloadSampleTemplate}
              className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Sample Excel Template
            </button>
            <label className="px-4 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Choose .xlsx / .csv
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileUpload} className="hidden" />
            </label>
          </div>
        </div>

        {rawHeaders.length > 0 && (
          <div className="space-y-4">
            {/* Interactive Column Mapping */}
            <div>
              <div className="text-xs font-bold text-stone-700 mb-2">Interactive Column Mapping</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
                {TARGET_FIELDS.map(tf => (
                  <div key={tf.key} className="bg-stone-50 p-2 rounded-lg border border-stone-200">
                    <label className="block text-[10px] font-bold text-stone-600 mb-1">{tf.label}</label>
                    <select
                      value={mapping[tf.key] || ''}
                      onChange={e => setMapping(m => ({ ...m, [tf.key]: e.target.value }))}
                      className="w-full px-2 py-1 border border-stone-300 rounded bg-white text-xs"
                    >
                      <option value="">-- Ignore --</option>
                      {rawHeaders.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Pre-Import Validation Preview */}
            <div className="border border-stone-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-stone-50 border-b flex items-center justify-between text-xs">
                <span className="font-bold">
                  Pre-Import Validation Preview: <span className="text-emerald-700">{validCount} valid</span> / {mappedPreview.length} rows
                </span>
                <button
                  onClick={handleCommitImport}
                  disabled={busy || validCount === 0}
                  className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold rounded-lg cursor-pointer"
                >
                  {busy ? 'Importing...' : `Import ${validCount} Valid Rows`}
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-stone-50 text-stone-500 border-b">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Item Name</th>
                      <th className="px-3 py-2">Metal / Cat</th>
                      <th className="px-3 py-2 text-right">Gross</th>
                      <th className="px-3 py-2 text-right">Net Wt</th>
                      <th className="px-3 py-2">Tray</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {mappedPreview.slice(0, 100).map(r => (
                      <tr key={r._rowNum} className={r._valid ? '' : 'bg-red-50'}>
                        <td className="px-3 py-1.5">{r._rowNum}</td>
                        <td className="px-3 py-1.5">
                          {r._valid ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold"><CheckCircle2 className="w-3.5 h-3.5" /> Ready</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-700 font-bold"><AlertCircle className="w-3.5 h-3.5" /> Missing fields</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 font-mono font-bold">{r.item_code}</td>
                        <td className="px-3 py-1.5">{r.item_name}</td>
                        <td className="px-3 py-1.5">{r.metal_type || 'From category'} · {r.category || 'Ring'}</td>
                        <td className="px-3 py-1.5 text-right">{r.gross_wt}</td>
                        <td className="px-3 py-1.5 text-right font-bold">{r._netWt} g</td>
                        <td className="px-3 py-1.5">{r.tray_location || 'TRAY-A1'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {importResult && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1">
            <div className="font-bold text-emerald-900">
              Import Complete: {importResult.inserted} items added! ({importResult.skippedCount} skipped)
            </div>
            {importResult.skipped?.length > 0 && (
              <div className="text-amber-900">
                <div className="flex items-center justify-between font-bold mb-1">
                  <span>Skipped rows (not imported):</span>
                  <button
                    onClick={() => exportSheetsToExcel([{ name: 'Skipped', rows: importResult.skipped }], `Ameer_Import_Skipped_${todayLocal()}.xlsx`)}
                    className="px-2 py-1 bg-white border border-amber-300 rounded cursor-pointer"
                  >
                    Download list
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto bg-white border border-amber-200 rounded">
                  {importResult.skipped.map((sk, i) => (
                    <div key={i} className="px-2 py-1 border-b border-amber-100">
                      <span className="font-mono font-bold">{sk.item_code || '(blank)'}</span> - {sk.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
