import { useState } from 'react';
import { X, Save } from 'lucide-react';
import { api } from '../lib/api';
import { GOLD_PURITIES } from '../lib/format';

// "Add New <metal> Category" from the Stock page "+". Name is required; the 2-4 character code is
// generated from the name when left blank. The server refuses a name or code that already exists.
export default function AddCategoryModal({ metal, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('');
  const [purity, setPurity] = useState('916');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isGold = metal === 'Gold';

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const created = await api.post('/api/stock/categories', {
        name,
        prefix,
        metal_type: metal,
        ...(isGold ? { default_purity: purity } : {})
      });
      onCreated(created);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const input = 'w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none';
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <form onSubmit={handleSave} className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
        <div className="px-5 py-3 bg-amber-950 text-amber-50 flex items-center justify-between">
          <h3 className="font-bold text-sm">Add New {metal} Category</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-amber-900 text-amber-200 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-3">
          <div className="text-xs text-stone-600">
            Metal type: <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">{metal}</span>
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">Category Name *</label>
            <input autoFocus required value={name} onChange={e => setName(e.target.value)} placeholder="e.g., Nose Pin / Oddiyanam" className={input} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">Code Prefix (optional, 2–4 chars)</label>
            <input
              value={prefix}
              maxLength={4}
              onChange={e => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="Auto-generated if blank (e.g., NP)"
              className={`${input} font-mono`}
            />
          </div>
          {isGold && (
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Default Purity</label>
              <select value={purity} onChange={e => setPurity(e.target.value)} className={`${input} bg-white`}>
                {GOLD_PURITIES.map(p => <option key={p}>{p}</option>)}
              </select>
            </div>
          )}
          <p className="text-[11px] text-stone-500">
            A name or code that already exists is refused. Tag numbers {isGold ? 'start at 9001' : 'start at 001'} for this category.
          </p>
          {error && <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">{error}</div>}
        </div>
        <div className="px-5 py-3 border-t border-stone-200 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg flex items-center gap-1.5 cursor-pointer">
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Category'}
          </button>
        </div>
      </form>
    </div>
  );
}
