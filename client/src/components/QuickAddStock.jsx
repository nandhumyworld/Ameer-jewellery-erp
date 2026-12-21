import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Sparkles, Trash2, Save } from 'lucide-react';
import { api } from '../lib/api';
import { METALS, formatINR } from '../lib/format';
import PurityInput from './PurityInput';
import AddCategoryModal from './AddCategoryModal';

const emptyRow = () => ({ item_code: '', gross_wt: '', stone_wt: '', huid: '', item_name: '', fixed_price: '' });
const num = v => parseFloat(v) || 0;
const MAX_ROWS = 200;

const inputCls = 'w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none';
const cellCls = 'w-full px-2 py-1 text-xs border border-stone-300 rounded focus:ring-1 focus:ring-amber-500 outline-none';
const Label = ({ children, accent }) => (
  <label className={`block text-[11px] font-semibold mb-1 ${accent ? 'text-rose-700' : 'text-stone-600'}`}>{children}</label>
);

// Quick add stock. Two modes:
//   Retail (tagged pieces): "No. of Quantity" makes that many rows, one tag each. Every row can be
//     edited (tag, weight, HUID / name, price); all are saved together and their tags print together.
//   Bulk lot: one tag for many identical pieces (weight + piece count), as before.
// Imitation has a pricing mode: Fixed price (MRP) or Gram rate (weight x rate = the fixed sale price).
export default function QuickAddStock({ canAddCategory, onCategories, onSaved }) {
  const [mode, setMode] = useState('RETAIL');
  const [categories, setCategories] = useState([]);
  const [top, setTop] = useState({
    metal_type: 'Gold',
    category: '',
    purity: '',
    item_name: '',
    va_percent: '0',
    making_charge: '0',
    fixed_price: '',
    tray_location: 'MAIN STORE',
    pricing_mode: 'FIXED',
    rate_per_gram: '',
    purchase_price: ''
  });
  const [bulk, setBulk] = useState({ item_code: '', gross_wt: '', stone_wt: '0', quantity: '10', huid: '' });
  const [rows, setRows] = useState([emptyRow()]);
  const [suggested, setSuggested] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [addingCategory, setAddingCategory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tableRef = useRef(null);
  const saveRef = useRef(null);

  const isImitation = top.metal_type === 'Imitation';
  const gramRate = isImitation && top.pricing_mode === 'GRAM_RATE';
  const isBulk = mode === 'BULK';
  const metalCategories = categories.filter(c => c.metal_type === top.metal_type);
  const set = (k, v) => setTop(t => ({ ...t, [k]: v }));

  // ---------- categories ----------
  const applyCategory = (c) => {
    setTop(t => ({
      ...t,
      category: c.name,
      metal_type: c.metal_type || t.metal_type,
      // Category's purity (e.g. 916), else keep what was typed while staying on the same metal.
      purity: c.default_purity || (c.metal_type === t.metal_type ? t.purity : ''),
      va_percent: String(Number(c.default_va_percent) || 0)
    }));
  };

  const loadCategories = async (selectName = null) => {
    try {
      const list = await api.get('/api/stock/categories');
      setCategories(list);
      onCategories?.(list);
      const pick = selectName
        ? list.find(c => c.name === selectName)
        : list.find(c => c.metal_type === top.metal_type) || list[0];
      if (pick) applyCategory(pick);
    } catch {
      // ignore
    }
  };

  useEffect(() => { loadCategories(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleMetalChange = (metal) => {
    setTop(t => ({ ...t, metal_type: metal, purity: '', category: '' }));
    const first = categories.find(c => c.metal_type === metal);
    if (first) applyCategory(first);
  };

  // ---------- suggested tag numbers (preview; the server hands out the real ones) ----------
  const rowCount = rows.length;
  useEffect(() => {
    if (!top.category) { setSuggested([]); return undefined; }
    const count = isBulk ? 1 : rowCount;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/api/stock/next-codes?category=${encodeURIComponent(top.category)}&count=${count}`);
        setSuggested(res.codes || []);
      } catch {
        setSuggested([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [top.category, rowCount, isBulk, refreshKey]);

  // Rows without a typed tag get the suggestions in order.
  const rowCodes = useMemo(() => {
    let k = 0;
    return rows.map(r => (r.item_code ? r.item_code : suggested[k++] || ''));
  }, [rows, suggested]);

  // ---------- rows ----------
  const setRowCount = (n) => {
    const count = Math.min(MAX_ROWS, Math.max(1, parseInt(n, 10) || 1));
    setRows(list => Array.from({ length: count }, (_, i) => list[i] || emptyRow()));
  };
  const setRow = (idx, key, value) => setRows(list => list.map((r, i) => (i === idx ? { ...r, [key]: value } : r)));
  const removeRow = idx => setRows(list => (list.length > 1 ? list.filter((_, i) => i !== idx) : list));

  // Enter in a row's first number box jumps to the same box on the next row (scanner / keypad speed).
  const jumpNext = (e, idx) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const next = tableRef.current?.querySelector(`[data-row="${idx + 1}"]`);
    if (next) next.focus();
    else saveRef.current?.focus();
  };

  const rowPrice = (r) => {
    if (gramRate) return Number((num(r.gross_wt) * num(top.rate_per_gram)).toFixed(2));
    return r.fixed_price !== '' ? num(r.fixed_price) : num(top.fixed_price);
  };
  const totals = useMemo(() => rows.reduce((acc, r) => ({
    gross: acc.gross + num(r.gross_wt),
    net: acc.net + Math.max(0, num(r.gross_wt) - num(r.stone_wt)),
    value: acc.value + rowPrice(r)
  }), { gross: 0, net: 0, value: 0 }), [rows, top.fixed_price, top.rate_per_gram, gramRate]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- save ----------
  const blankToUndef = v => (String(v ?? '').trim() === '' ? undefined : v);

  const saveRows = async () => {
    const res = await api.post('/api/stock/batch', {
      category: top.category,
      metal_type: top.metal_type,
      purity: top.purity,
      item_name: top.item_name,
      va_percent: num(top.va_percent),
      making_charge: num(top.making_charge),
      fixed_price: blankToUndef(top.fixed_price),
      tray_location: top.tray_location,
      pricing_mode: isImitation ? top.pricing_mode : undefined,
      rate_per_gram: gramRate ? top.rate_per_gram : undefined,
      purchase_price: blankToUndef(top.purchase_price),
      pieces: rows.map(r => ({
        item_code: blankToUndef(r.item_code),
        gross_wt: num(r.gross_wt),
        stone_wt: num(r.stone_wt),
        huid: r.huid,
        item_name: blankToUndef(r.item_name),
        fixed_price: gramRate ? undefined : blankToUndef(r.fixed_price)
      }))
    });
    setRows(list => list.map(() => emptyRow()));
    return res.items;
  };

  const saveBulk = async () => {
    const res = await api.post('/api/stock', {
      stock_type: 'BULK',
      category: top.category,
      metal_type: top.metal_type,
      purity: top.purity,
      item_name: top.item_name || (isImitation ? top.category : ''),
      item_code: bulk.item_code || undefined,
      gross_wt: num(bulk.gross_wt),
      stone_wt: num(bulk.stone_wt),
      quantity: Math.max(1, parseInt(bulk.quantity, 10) || 1),
      va_percent: num(top.va_percent),
      making_charge: num(top.making_charge),
      fixed_price: top.fixed_price === '' ? null : num(top.fixed_price),
      purchase_price: blankToUndef(top.purchase_price),
      huid: bulk.huid,
      tray_location: top.tray_location
    });
    setBulk(b => ({ ...b, item_code: '', gross_wt: '', stone_wt: '0', huid: '' }));
    return [res.item];
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!top.category) { setError(`Choose a ${top.metal_type} category${canAddCategory ? ' or add one with +' : ''}`); return; }
    setSaving(true);
    try {
      const saved = isBulk ? await saveBulk() : await saveRows();
      setTop(t => ({ ...t, item_name: '', fixed_price: isImitation && !gramRate ? t.fixed_price : '' }));
      setRefreshKey(k => k + 1);
      onSaved?.(saved);
    } catch (err) {
      setError(err.message);
      setRefreshKey(k => k + 1);
    } finally {
      setSaving(false);
    }
  };

  // ---------- render ----------
  const modeBtn = (id, labelText) => (
    <button
      type="button"
      onClick={() => setMode(id)}
      className={`px-3 py-1 rounded-md font-medium cursor-pointer ${mode === id ? 'bg-amber-500 text-amber-950' : 'text-amber-200'}`}
    >
      {labelText}
    </button>
  );

  return (
    <>
    <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-amber-200 shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 bg-amber-950 text-amber-50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-300" />
          <h2 className="font-bold text-sm">Quick Add Stock (Multi-Row Entry) &amp; Batch Tag Print</h2>
        </div>
        <div className="inline-flex bg-amber-900/80 rounded-lg p-0.5 text-xs">
          {modeBtn('RETAIL', 'Retail (Tagged Pieces)')}
          {modeBtn('BULK', 'Bulk Lot (one tag, many pcs)')}
        </div>
      </div>

      <div className="p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div>
          <Label>Metal Type</Label>
          <select value={top.metal_type} onChange={e => handleMetalChange(e.target.value)} className={`${inputCls} bg-white font-semibold`}>
            {METALS.map(m => <option key={m}>{m}</option>)}
          </select>
        </div>

        <div>
          <Label>Category</Label>
          <div className="flex gap-1">
            <select
              required
              value={top.category}
              onChange={e => { const c = categories.find(x => x.name === e.target.value); if (c) applyCategory(c); }}
              className={`${inputCls} min-w-0 bg-white`}
            >
              {metalCategories.length === 0 && <option value="">{canAddCategory ? 'No categories - press +' : 'No categories yet'}</option>}
              {metalCategories.map(c => <option key={c.id} value={c.name}>{c.name} ({c.prefix})</option>)}
            </select>
            {canAddCategory && (
              <button
                type="button"
                onClick={() => setAddingCategory(true)}
                title={`Add a ${top.metal_type} category`}
                className="shrink-0 px-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {isImitation ? (
          <div>
            <Label accent>Pricing Mode</Label>
            <select value={top.pricing_mode} onChange={e => set('pricing_mode', e.target.value)} className={`${inputCls} bg-white border-rose-300`}>
              <option value="FIXED">Fixed Price (MRP only)</option>
              <option value="GRAM_RATE">Gram Rate (Wt × Rate/g)</option>
            </select>
          </div>
        ) : (
          <div>
            <Label>Purity</Label>
            <PurityInput metal={top.metal_type} value={top.purity} onChange={v => set('purity', v)} className={inputCls} />
          </div>
        )}

        <div className="col-span-2 sm:col-span-3">
          <Label>{isImitation ? 'Item Name / Note (optional)' : 'Item Name / Design *'}</Label>
          <input
            type="text"
            required={!isImitation}
            placeholder={isImitation ? `e.g., Fancy AD Ring (blank = ${top.category || 'category'})` : 'e.g., Casting Peacock Ring'}
            value={top.item_name}
            onChange={e => set('item_name', e.target.value)}
            className={inputCls}
          />
        </div>

        {isImitation ? (
          <>
            {gramRate ? (
              <div>
                <Label accent>Rate per gram (₹) *</Label>
                <input type="number" step="0.01" min="0.01" required value={top.rate_per_gram} onChange={e => set('rate_per_gram', e.target.value)} className={inputCls} />
              </div>
            ) : (
              <div>
                <Label accent>Fixed Sale Price / MRP (₹) {isBulk ? '*' : ''}</Label>
                <input
                  type="number" step="1" min="1" required={isBulk}
                  placeholder={isBulk ? '' : 'or per row'}
                  value={top.fixed_price}
                  onChange={e => set('fixed_price', e.target.value)}
                  className={inputCls}
                />
              </div>
            )}
            <div>
              <Label>Purchase Price (₹, opt.)</Label>
              <input type="number" step="1" min="0" value={top.purchase_price} onChange={e => set('purchase_price', e.target.value)} className={inputCls} />
            </div>
          </>
        ) : (
          <>
            <div>
              <Label>VA %</Label>
              <input type="number" step="0.1" min="0" value={top.va_percent} onChange={e => set('va_percent', e.target.value)} className={inputCls} />
            </div>
            <div>
              <Label>Making Charge (₹)</Label>
              <input type="number" step="1" min="0" value={top.making_charge} onChange={e => set('making_charge', e.target.value)} className={inputCls} />
            </div>
            <div>
              <Label>Fixed Price (₹, optional)</Label>
              <input type="number" step="1" min="0" placeholder="by weight" value={top.fixed_price} onChange={e => set('fixed_price', e.target.value)} className={inputCls} />
            </div>
          </>
        )}

        <div>
          <Label>Tray Location</Label>
          <input type="text" required value={top.tray_location} onChange={e => set('tray_location', e.target.value.toUpperCase())} className={`${inputCls} font-semibold`} />
        </div>

        {isBulk ? (
          <>
            <div>
              <Label>Lot Tag (next free)</Label>
              <input
                type="text"
                value={bulk.item_code || suggested[0] || ''}
                onChange={e => setBulk(b => ({ ...b, item_code: e.target.value.toUpperCase() }))}
                className={`${inputCls} font-mono font-bold bg-amber-50/40`}
              />
            </div>
            <div>
              <Label>Gross Wt (g) {top.fixed_price ? '' : '*'}</Label>
              <input type="number" step="0.001" min="0" required={!top.fixed_price} value={bulk.gross_wt} onChange={e => setBulk(b => ({ ...b, gross_wt: e.target.value }))} className={`${inputCls} font-semibold`} />
            </div>
            <div>
              <Label>Stone Wt (g)</Label>
              <input type="number" step="0.001" min="0" value={bulk.stone_wt} onChange={e => setBulk(b => ({ ...b, stone_wt: e.target.value }))} className={inputCls} />
            </div>
            <div>
              <Label>Net Wt (g)</Label>
              <div className="w-full px-2.5 py-2 text-sm font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
                {Math.max(0, num(bulk.gross_wt) - num(bulk.stone_wt)).toFixed(3)} g
              </div>
            </div>
            <div>
              <Label>Pieces in Lot</Label>
              <input type="number" min="1" value={bulk.quantity} onChange={e => setBulk(b => ({ ...b, quantity: e.target.value }))} className={`${inputCls} font-bold`} />
            </div>
            {!isImitation && (
              <div>
                <Label>HUID</Label>
                <input type="text" maxLength={10} value={bulk.huid} onChange={e => setBulk(b => ({ ...b, huid: e.target.value.toUpperCase() }))} className={`${inputCls} font-mono`} />
              </div>
            )}
          </>
        ) : (
          <div>
            <Label>No. of Quantity</Label>
            <input
              type="number"
              min="1"
              max={MAX_ROWS}
              value={rows.length}
              onChange={e => setRowCount(e.target.value)}
              className={`${inputCls} font-bold border-amber-400 bg-amber-50/40`}
            />
          </div>
        )}
      </div>

      {!isBulk && (
        <div className="mx-4 mb-3 border border-amber-200 rounded-lg overflow-hidden">
          <div className="px-3 py-2 bg-amber-50 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap gap-4">
              <span>Rows: <strong>{rows.length}</strong></span>
              {isImitation
                ? <span>Total sale value: <strong>{formatINR(totals.value)}</strong></span>
                : <>
                  <span>Total gross: <strong>{totals.gross.toFixed(3)} g</strong></span>
                  <span>Total net: <strong>{totals.net.toFixed(3)} g</strong></span>
                </>}
            </span>
            <span className="flex items-center gap-2">
              <span className="text-stone-500">Enter in {gramRate || !isImitation ? 'the weight' : 'the price'} jumps to the next row</span>
              <button
                type="button"
                onClick={() => setRowCount(rows.length + 1)}
                className="px-2 py-1 border border-amber-300 bg-white hover:bg-amber-100 rounded font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Row
              </button>
            </span>
          </div>
          <div ref={tableRef} className="max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-stone-50 text-stone-500 border-b sticky top-0">
                <tr>
                  <th className="px-2 py-1.5 text-left w-10">#</th>
                  <th className="px-2 py-1.5 text-left w-32">Tag / Barcode</th>
                  {isImitation ? (
                    <>
                      <th className="px-2 py-1.5 text-left">Item Name</th>
                      {gramRate && <th className="px-2 py-1.5 text-left w-28">Weight (g) *</th>}
                      <th className="px-2 py-1.5 text-left w-28">{gramRate ? 'Price (Wt × Rate)' : 'Price / MRP (₹) *'}</th>
                    </>
                  ) : (
                    <>
                      <th className="px-2 py-1.5 text-left w-28">Gross Wt (g) {top.fixed_price ? '' : '*'}</th>
                      <th className="px-2 py-1.5 text-left w-24">Stone Wt (g)</th>
                      <th className="px-2 py-1.5 text-left w-24">Net Wt</th>
                      <th className="px-2 py-1.5 text-left w-28">HUID (opt.)</th>
                    </>
                  )}
                  <th className="px-2 py-1.5 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r, idx) => (
                  <tr key={idx}>
                    <td className="px-2 py-1 font-bold text-stone-500">{idx + 1}</td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={rowCodes[idx]}
                        title={r.item_code ? 'Typed tag' : 'Next free tag (type over it to use another)'}
                        onChange={e => setRow(idx, 'item_code', e.target.value.toUpperCase().trim())}
                        className={`${cellCls} font-mono font-bold ${r.item_code ? 'bg-sky-50 border-sky-300' : 'bg-stone-50'}`}
                      />
                    </td>
                    {isImitation ? (
                      <>
                        <td className="px-2 py-1">
                          <input
                            type="text"
                            value={r.item_name}
                            placeholder={top.item_name || top.category}
                            onChange={e => setRow(idx, 'item_name', e.target.value)}
                            className={cellCls}
                          />
                        </td>
                        {gramRate && (
                          <td className="px-2 py-1">
                            <input
                              data-row={idx}
                              type="number" step="0.001" min="0.001" required
                              value={r.gross_wt}
                              onChange={e => setRow(idx, 'gross_wt', e.target.value)}
                              onKeyDown={e => jumpNext(e, idx)}
                              className={`${cellCls} font-semibold`}
                            />
                          </td>
                        )}
                        <td className="px-2 py-1">
                          {gramRate ? (
                            <div className="px-2 py-1 font-bold text-emerald-800">{formatINR(rowPrice(r))}</div>
                          ) : (
                            <input
                              data-row={idx}
                              type="number" step="1" min="1"
                              required={!top.fixed_price}
                              value={r.fixed_price}
                              placeholder={top.fixed_price || ''}
                              onChange={e => setRow(idx, 'fixed_price', e.target.value)}
                              onKeyDown={e => jumpNext(e, idx)}
                              className={`${cellCls} font-semibold`}
                            />
                          )}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-1">
                          <input
                            data-row={idx}
                            type="number" step="0.001" min="0"
                            required={!top.fixed_price}
                            value={r.gross_wt}
                            placeholder="0.000"
                            onChange={e => setRow(idx, 'gross_wt', e.target.value)}
                            onKeyDown={e => jumpNext(e, idx)}
                            className={`${cellCls} font-semibold`}
                          />
                        </td>
                        <td className="px-2 py-1">
                          <input type="number" step="0.001" min="0" value={r.stone_wt} placeholder="0" onChange={e => setRow(idx, 'stone_wt', e.target.value)} className={cellCls} />
                        </td>
                        <td className="px-2 py-1 font-bold text-amber-800">{Math.max(0, num(r.gross_wt) - num(r.stone_wt)).toFixed(3)} g</td>
                        <td className="px-2 py-1">
                          <input type="text" maxLength={10} value={r.huid} onChange={e => setRow(idx, 'huid', e.target.value.toUpperCase())} className={`${cellCls} font-mono`} />
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1 text-right">
                      {rows.length > 1 && (
                        <button type="button" onClick={() => removeRow(idx)} className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer" title="Remove row">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && (
        <div className="mx-4 mb-3 px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">{error}</div>
      )}

      <div className="px-4 pb-4 flex justify-end">
        <button
          ref={saveRef}
          type="submit"
          disabled={saving}
          className="py-2.5 px-5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-sm rounded-lg flex items-center gap-2 shadow-sm cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : isBulk ? 'Save Lot & Print Tag' : `Save All (${rows.length}) & Print Tags`}
        </button>
      </div>
    </form>

      {addingCategory && (
        <AddCategoryModal
          metal={top.metal_type}
          onClose={() => setAddingCategory(false)}
          onCreated={c => { setAddingCategory(false); loadCategories(c.name); }}
        />
      )}
    </>
  );
}
