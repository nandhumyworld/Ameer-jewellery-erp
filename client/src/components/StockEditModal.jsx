import { useEffect, useState } from 'react';
import { X, Save, Printer, History, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { METALS } from '../lib/format';
import PurityInput from './PurityInput';

const STATUSES = [
  { id: 'AVAILABLE', label: 'Available' },
  { id: 'AT_KARIGAR', label: 'At Karigar' },
  { id: 'POLISH', label: 'Polish' },
  { id: 'DISPLAY', label: 'Display' }
];

const toForm = it => ({
  item_name: it.item_name ?? '',
  category: it.category ?? '',
  metal_type: it.metal_type ?? '',
  purity: it.purity ?? '',
  gross_wt: String(it.gross_wt ?? ''),
  stone_wt: String(it.stone_wt ?? '0'),
  va_percent: String(it.va_percent ?? '0'),
  making_charge: String(it.making_charge ?? '0'),
  fixed_price: it.fixed_price == null ? '' : String(it.fixed_price),
  purchase_price: it.purchase_price == null ? '' : String(it.purchase_price),
  huid: it.huid ?? '',
  tray_location: it.tray_location ?? '',
  status: it.status ?? 'AVAILABLE',
  quantity: String(it.quantity ?? '1'),
  lot_check: it.lot_check ?? ''
});

const label = 'block text-[11px] font-semibold text-stone-600 mb-1';
const input = 'w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none';

// Edit one stock item. The tag number is shown but can't be changed.
export default function StockEditModal({ item, categories = [], onClose, onSaved, onPrint, onHistory }) {
  const [form, setForm] = useState(() => toForm(item));
  const [version, setVersion] = useState(item.row_version);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null); // { item, changes }

  useEffect(() => {
    setForm(toForm(item));
    setVersion(item.row_version);
    setSaved(null);
    setError('');
  }, [item.id]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const currentNote = (saved?.item ?? item).lot_check || '';
  const isLot = item.stock_type === 'BULK';
  const net = Math.max(0, (parseFloat(form.gross_wt) || 0) - (parseFloat(form.stone_wt) || 0));
  // Only the categories of the item's metal (plus its current one, even if it is hidden or another metal).
  const metalOf = m => String(m || '').split(' ')[0];
  const sameMetal = categories.filter(c => c.metal_type === metalOf(form.metal_type));
  const catOptions = sameMetal.some(c => c.name === form.category)
    ? sameMetal
    : [{ id: 'cur', name: form.category, prefix: '' }, ...sameMetal];

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const body = { ...form, row_version: version };
      if (!isLot) delete body.quantity;
      const res = await api.patch(`/api/stock/${item.id}`, body);
      setVersion(res.item.row_version);
      setForm(toForm(res.item));
      setSaved(res);
      onSaved?.(res.item);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <form onSubmit={handleSave} className="bg-white rounded-xl shadow-2xl max-w-3xl w-full overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-3 bg-amber-950 text-amber-50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm">Edit item</h3>
            <p className="text-xs text-amber-200/80">
              Tag <span className="font-mono font-bold text-amber-100">{item.item_code}</span> (can't be changed)
              {isLot && ' · Bulk lot'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-amber-900 text-amber-200 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {currentNote && (
            <div className="px-3 py-2 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="font-bold">Needs checking</div>
                <div>{currentNote}</div>
                <label className="mt-1 inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input type="checkbox" checked={form.lot_check === ''} onChange={e => set('lot_check', e.target.checked ? '' : currentNote)} />
                  Checked and corrected: clear this note when saving
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2 sm:col-span-4">
              <label className={label}>Item Name *</label>
              <input required value={form.item_name} onChange={e => set('item_name', e.target.value)} className={input} />
            </div>
            <div className="col-span-2">
              <label className={label}>Category</label>
              <select value={form.category} onChange={e => set('category', e.target.value)} className={`${input} bg-white`}>
                {catOptions.map(c => <option key={c.id} value={c.name}>{c.name}{c.prefix ? ` (${c.prefix})` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Metal</label>
              <select value={form.metal_type} onChange={e => set('metal_type', e.target.value)} className={`${input} bg-white`}>
                {(METALS.includes(form.metal_type) ? METALS : [form.metal_type, ...METALS]).map(m => <option key={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Purity</label>
              <PurityInput metal={form.metal_type} value={form.purity} onChange={v => set('purity', v)} className={input} />
            </div>
            <div>
              <label className={label}>Gross Wt (g)</label>
              <input type="number" step="0.001" min="0" value={form.gross_wt} onChange={e => set('gross_wt', e.target.value)} className={`${input} font-semibold`} />
            </div>
            <div>
              <label className={label}>Stone Wt (g)</label>
              <input type="number" step="0.001" min="0" value={form.stone_wt} onChange={e => set('stone_wt', e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>Net Wt (worked out)</label>
              <div className="px-2.5 py-2 text-sm font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">{net.toFixed(3)} g</div>
            </div>
            {isLot ? (
              <div>
                <label className={label}>Pieces in lot</label>
                <input type="number" min="0" step="1" value={form.quantity} onChange={e => set('quantity', e.target.value)} className={`${input} font-bold`} />
              </div>
            ) : <div />}
            <div>
              <label className={label}>VA %</label>
              <input type="number" step="0.1" min="0" value={form.va_percent} onChange={e => set('va_percent', e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>Making Charge (₹)</label>
              <input type="number" step="1" min="0" value={form.making_charge} onChange={e => set('making_charge', e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>{String(form.metal_type).startsWith('Imitation') ? 'Sale Price / MRP (₹)' : 'Fixed Price (₹)'}</label>
              <input type="number" step="1" min="0" placeholder="by weight" value={form.fixed_price} onChange={e => set('fixed_price', e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>Purchase Price (₹, opt.)</label>
              <input type="number" step="1" min="0" value={form.purchase_price} onChange={e => set('purchase_price', e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>HUID</label>
              <input maxLength={10} value={form.huid} onChange={e => set('huid', e.target.value.toUpperCase())} className={`${input} font-mono`} />
            </div>
            <div className="col-span-2">
              <label className={label}>Tray</label>
              <input required value={form.tray_location} onChange={e => set('tray_location', e.target.value.toUpperCase())} className={`${input} font-semibold`} />
            </div>
            <div className="col-span-2">
              <label className={label}>Status</label>
              <select value={form.status} onChange={e => set('status', e.target.value)} className={`${input} bg-white`}>
                {STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
          </div>

          {error && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">{error}</div>
          )}
          {saved && (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg">
              {saved.changes.length ? (
                <>
                  <div className="font-bold mb-1">Saved {saved.changes.length} change(s):</div>
                  {saved.changes.map(c => (
                    <div key={c.field}>{c.label}: <span className="line-through text-stone-500">{c.from || '(blank)'}</span> → <strong>{c.to || '(blank)'}</strong></div>
                  ))}
                  <div className="mt-1">If the weight, price or HUID changed, re-print the tag.</div>
                </>
              ) : <div className="font-bold">Nothing was changed.</div>}
            </div>
          )}
        </div>

        <div className="px-5 py-3 bg-white border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={() => onHistory?.(item)} className="px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 rounded-lg flex items-center gap-1.5 cursor-pointer">
            <History className="w-4 h-4" /> History
          </button>
          <div className="flex items-center gap-2">
            {saved && (
              <button type="button" onClick={() => onPrint?.(saved.item)} className="px-4 py-2 text-sm font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg flex items-center gap-1.5 cursor-pointer">
                <Printer className="w-4 h-4" /> Re-print tag
              </button>
            )}
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer">Close</button>
            <button type="submit" disabled={saving} className="px-5 py-2 text-sm font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg flex items-center gap-1.5 cursor-pointer">
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

const FIELD_LABELS = {
  item_name: 'Name', category: 'Category', metal_type: 'Metal', purity: 'Purity', gross_wt: 'Gross wt',
  stone_wt: 'Stone wt', net_wt: 'Net wt', va_percent: 'VA %', making_charge: 'Making charge', fixed_price: 'Fixed price', purchase_price: 'Purchase price',
  huid: 'HUID', tray_location: 'Tray', status: 'Status', quantity: 'Quantity', lot_check: 'Lot check note'
};
const SOURCE_LABELS = { EDIT: 'Edit form', EXCEL: 'Excel update', AUDIT: 'Audit' };

// Who changed which field of an item, from what to what, and when.
export function StockHistoryModal({ item, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/api/stock/${item.id}/history`).then(setData).catch(err => setError(err.message));
  }, [item.id]);

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden max-h-[85vh] flex flex-col">
        <div className="px-5 py-3 bg-stone-900 text-stone-50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm">Change history · <span className="font-mono">{item.item_code}</span></h3>
            {data && (
              <p className="text-xs text-stone-300">
                Added {new Date(data.item.created_at).toLocaleString()} {data.item.created_by ? `by ${data.item.created_by}` : ''}
              </p>
            )}
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-stone-700 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto">
          {error && <div className="p-4 text-xs text-red-700">{error}</div>}
          {data && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 space-y-0.5">
              <div>Added {new Date(data.item.created_at).toLocaleString()}{data.item.created_by ? ` by ${data.item.created_by}` : ''}</div>
              {(data.prints || []).length === 0
                ? <div>Tag not printed from the app yet.</div>
                : (data.prints || []).map((p, i) => (
                  <div key={i}>
                    Tag sent to printer {new Date(p.printed_at).toLocaleString()} by {p.printed_by} · {p.copies} cop{p.copies === 1 ? 'y' : 'ies'}
                    {p.template_name ? ` · ${p.template_name}` : ''}
                  </div>
                ))}
            </div>
          )}
          {data && !data.history.length && <div className="p-6 text-center text-xs text-stone-500">No changes since the item was added.</div>}
          {data && data.history.length > 0 && (
            <table className="w-full text-xs">
              <thead className="bg-stone-50 text-stone-500 border-b">
                <tr>
                  <th className="px-3 py-2 text-left">When</th>
                  <th className="px-3 py-2 text-left">Who</th>
                  <th className="px-3 py-2 text-left">Field</th>
                  <th className="px-3 py-2 text-left">From</th>
                  <th className="px-3 py-2 text-left">To</th>
                  <th className="px-3 py-2 text-left">Via</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {data.history.map((h, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 whitespace-nowrap">{new Date(h.changed_at).toLocaleString()}</td>
                    <td className="px-3 py-1.5">{h.changed_by}</td>
                    <td className="px-3 py-1.5 font-semibold">{FIELD_LABELS[h.field] || h.field}</td>
                    <td className="px-3 py-1.5 text-stone-500">{h.old_value || '(blank)'}</td>
                    <td className="px-3 py-1.5 font-bold">{h.new_value || '(blank)'}</td>
                    <td className="px-3 py-1.5 text-stone-500">{SOURCE_LABELS[h.source] || h.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
