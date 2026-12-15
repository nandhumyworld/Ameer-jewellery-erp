import { useState, useEffect } from 'react';
import { Lock, Trash2, ShieldAlert, Search } from 'lucide-react';
import { api } from '../lib/api';

export default function AdminDeletePage() {
  const [pin, setPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinError, setPinError] = useState('');

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [itemCode, setItemCode] = useState('');
  const [categories, setCategories] = useState([]);

  const [items, setItems] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [resultMsg, setResultMsg] = useState('');

  const verifyPin = async (e) => {
    e.preventDefault();
    setPinError('');
    try {
      await api.post('/api/settings/verify-pin', { pin });
      setUnlocked(true);
    } catch (err) {
      setPinError(err.message);
    }
  };

  const loadCategories = async () => {
    try {
      const f = await api.get('/api/stock/filters');
      setCategories(f.categories || []);
    } catch {
      // ignore
    }
  };

  const searchStock = async () => {
    if (!unlocked) return;
    const qs = new URLSearchParams({ fromDate, toDate, category, status, item_code: itemCode });
    const res = await api.get(`/api/admin/stock?${qs.toString()}`, { 'x-admin-pin': pin });
    setItems(res.items || []);
    setSelectedIds(new Set());
  };

  useEffect(() => {
    if (unlocked) {
      loadCategories();
      searchStock();
    }
  }, [unlocked]);

  const toggleAll = () => {
    if (selectedIds.size === items.length && items.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map(i => i.id)));
    }
  };

  const toggleOne = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePermanentDelete = async () => {
    if (!selectedIds.size) return;
    const confirmed = window.confirm(
      `PERMANENT DELETE WARNING:\nAre you sure you want to permanently hard-delete ${selectedIds.size} item(s) from the SQLite database?\nThis cannot be undone and leaves zero trace.`
    );
    if (!confirmed) return;

    const res = await api.post(
      '/api/admin/permanent-delete',
      { ids: Array.from(selectedIds) },
      { 'x-admin-pin': pin }
    );
    setResultMsg(`Permanently hard-deleted ${res.deletedCount} item(s) from SQLite database.`);
    searchStock();
  };

  if (!unlocked) {
    return (
      <div className="max-w-md mx-auto mt-10 bg-white rounded-2xl border border-red-200 shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-base text-stone-900">Admin Permanent Delete Manager</h2>
            <p className="text-xs text-stone-500">Enter 4-digit Admin PIN to unlock (Default PIN: 1234)</p>
          </div>
        </div>
        <form onSubmit={verifyPin} className="space-y-3">
          <input
            type="password"
            maxLength={4}
            autoFocus
            placeholder="Enter 4-digit PIN"
            value={pin}
            onChange={e => setPin(e.target.value)}
            className="w-full px-4 py-3 text-center text-xl tracking-[0.5em] font-mono font-bold border border-stone-300 rounded-xl focus:ring-2 focus:ring-red-500 outline-none"
          />
          {pinError && <div className="text-xs text-red-600 font-semibold text-center">{pinError}</div>}
          <button type="submit" className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-sm rounded-xl cursor-pointer">
            Unlock Permanent Delete Manager
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-red-900">
          <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
          <div className="text-xs">
            <strong className="text-sm block">Admin Date-Wise Multi-Select Permanent Delete Manager</strong>
            Hard-deletes selected items permanently from SQLite with zero trace left anywhere in the app.
          </div>
        </div>
        <button
          onClick={() => { setUnlocked(false); setPin(''); }}
          className="px-3 py-1.5 bg-white border border-red-300 text-red-800 rounded-lg text-xs font-bold cursor-pointer"
        >
          Lock Admin Panel
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">From Date</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">To Date</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Category</label>
          <select value={category} onChange={e => setCategory(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white">
            <option value="ALL">All Categories</option>
            {categories.map(c => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Status</label>
          <select value={status} onChange={e => setStatus(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white">
            <option value="ALL">All Status</option>
            <option value="AVAILABLE">AVAILABLE</option>
            <option value="SOLD">SOLD</option>
            <option value="AT_KARIGAR">AT_KARIGAR</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Item Code / Name</label>
          <input
            type="text" placeholder="RG-001..."
            value={itemCode} onChange={e => setItemCode(e.target.value)}
            className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
          />
        </div>
        <div className="flex items-end">
          <button
            onClick={searchStock}
            className="w-full py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" /> Filter
          </button>
        </div>
      </div>

      {resultMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold">
          {resultMsg}
        </div>
      )}

      {/* Multi-Select Table */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 flex items-center justify-between">
          <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={items.length > 0 && selectedIds.size === items.length}
              onChange={toggleAll}
            />
            Select All ({items.length} filtered items)
          </label>
          <button
            disabled={selectedIds.size === 0}
            onClick={handlePermanentDelete}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Permanently Delete Selected ({selectedIds.size})
          </button>
        </div>

        <div className="overflow-x-auto max-h-[55vh]">
          <table className="w-full text-xs text-left">
            <thead className="bg-stone-50 text-stone-500 border-b sticky top-0">
              <tr>
                <th className="px-3 py-2 w-10"></th>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Item Name</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2 text-right">Net Wt</th>
                <th className="px-3 py-2">Tray</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Added On</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {items.map(it => (
                <tr key={it.id} className={selectedIds.has(it.id) ? 'bg-red-50' : ''}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(it.id)}
                      onChange={() => toggleOne(it.id)}
                    />
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-amber-900">{it.item_code}</td>
                  <td className="px-3 py-2 font-medium">{it.item_name}</td>
                  <td className="px-3 py-2">{it.category}</td>
                  <td className="px-3 py-2 text-right font-bold">{Number(it.net_wt).toFixed(3)} g</td>
                  <td className="px-3 py-2">{it.tray_location}</td>
                  <td className="px-3 py-2">{it.status}</td>
                  <td className="px-3 py-2 text-stone-500">{it.created_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
