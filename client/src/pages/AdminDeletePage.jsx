import { useState, useEffect, useRef } from 'react';
import { Lock, Archive, ShieldAlert, Search, RotateCcw, ScanBarcode } from 'lucide-react';
import { api } from '../lib/api';
import { useScanAutoSubmit } from '../lib/scanner';

// Retire / Restore stock items. Items are never deleted: a retired item is hidden everywhere,
// stays in the database forever, and its tag number can never be used again.
export default function AdminDeletePage({ user }) {
  const isAdmin = user?.role === 'ADMIN';
  const [pin, setPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinError, setPinError] = useState('');

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [view, setView] = useState('ACTIVE');
  const [itemCode, setItemCode] = useState('');
  const [categories, setCategories] = useState([]);

  const [items, setItems] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [reason, setReason] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [scanCode, setScanCode] = useState('');
  const [scanMsg, setScanMsg] = useState(null);
  const scanRef = useRef(null);

  // Scan a tag: the item is added to the list (if not there) and ticked, ready to retire / restore.
  const handleScan = async () => {
    const code = scanCode.trim();
    if (!code) return;
    setScanCode('');
    try {
      const it = await api.get(`/api/admin/stock/by-tag/${encodeURIComponent(code)}`, { 'x-admin-pin': pin });
      setItems(list => (list.some(x => x.id === it.id) ? list : [it, ...list]));
      setSelectedIds(prev => new Set(prev).add(it.id));
      setScanMsg({ ok: true, text: `${it.item_code} · ${it.item_name} selected${it.retired_at ? ' (retired)' : ''}` });
    } catch (err) {
      setScanMsg({ ok: false, text: err.message });
    }
    scanRef.current?.focus();
  };
  const onScanKey = useScanAutoSubmit(() => handleScan());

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

  const searchStock = async (viewOverride) => {
    if (!unlocked) return;
    const qs = new URLSearchParams({ fromDate, toDate, category, status, item_code: itemCode, retired: viewOverride || view });
    try {
      const res = await api.get(`/api/admin/stock?${qs.toString()}`, { 'x-admin-pin': pin });
      setItems(res.items || []);
      setSelectedIds(new Set());
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  useEffect(() => {
    if (unlocked) {
      loadCategories();
      searchStock();
    }
  }, [unlocked]);

  const changeView = (v) => {
    setView(v);
    setResultMsg('');
    searchStock(v);
  };

  const toggleAll = () => {
    if (selectedIds.size === items.length && items.length > 0) setSelectedIds(new Set());
    else setSelectedIds(new Set(items.map(i => i.id)));
  };

  const toggleOne = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedItems = items.filter(i => selectedIds.has(i.id));
  const selectedActive = selectedItems.filter(i => !i.retired_at);
  const selectedRetired = selectedItems.filter(i => i.retired_at);

  const runAction = async (action) => {
    setResultMsg('');
    setErrorMsg('');
    const list = action === 'retire' ? selectedActive : selectedRetired;
    if (!list.length) return;
    if (reason.trim().length < 3) {
      setErrorMsg('Enter a reason (at least 3 characters) before continuing.');
      return;
    }
    try {
      const res = await api.post(`/api/admin/${action}`, { ids: list.map(i => i.id), reason }, { 'x-admin-pin': pin });
      setResultMsg(
        action === 'retire'
          ? `Retired ${res.retiredCount} item(s): ${res.codes.join(', ')}. Their tag numbers can never be used again.`
          : `Restored ${res.restoredCount} item(s) to stock: ${res.codes.join(', ')}.`
      );
      setReason('');
      searchStock();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  if (!unlocked) {
    return (
      <div className="max-w-md mx-auto mt-10 bg-white rounded-2xl border border-red-200 shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-base text-stone-900">Retire Stock Items</h2>
            <p className="text-xs text-stone-500">Enter the 4-digit Admin PIN to unlock</p>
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
            Unlock
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-amber-950">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
          <div className="text-xs">
            <strong className="text-sm block">Retire Stock Items</strong>
            Retired items are hidden from billing, stock, audit and closing, but are kept forever with their history.
            A retired tag number can never be given to another item.{isAdmin ? ' As admin you can restore a retired item (same tag).' : ''}
          </div>
        </div>
        <button
          onClick={() => { setUnlocked(false); setPin(''); }}
          className="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-lg text-xs font-bold cursor-pointer"
        >
          Lock
        </button>
      </div>

      {/* View switch */}
      <div className="flex gap-1.5 text-xs font-bold">
        {[['ACTIVE', 'Active items'], ['RETIRED', 'Retired items'], ['ALL', 'All']].map(([v, label]) => (
          <button
            key={v}
            onClick={() => changeView(v)}
            className={`px-3.5 py-1.5 rounded-lg cursor-pointer ${view === v ? 'bg-stone-900 text-white' : 'bg-white border border-stone-300 text-stone-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scan to select */}
      <form
        onSubmit={e => { e.preventDefault(); handleScan(); }}
        className="bg-white p-3 rounded-xl border-2 border-amber-300 shadow-xs flex flex-wrap items-center gap-2 text-xs"
      >
        <div className="relative flex-1 min-w-56">
          <ScanBarcode className="w-5 h-5 text-amber-700 absolute left-3 top-2" />
          <input
            ref={scanRef}
            type="text"
            placeholder="Scan a tag (or type it and press Enter) to select it..."
            value={scanCode}
            onKeyDown={onScanKey}
            onChange={e => setScanCode(e.target.value.toUpperCase())}
            className="w-full pl-10 pr-3 py-2 text-sm font-mono font-bold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
          />
        </div>
        <button type="submit" className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer">Select</button>
        {scanMsg && <span className={`font-semibold ${scanMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{scanMsg.text}</span>}
      </form>

      {/* Filters */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Added From</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Added To</label>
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
            <option value="POLISH">POLISH</option>
            <option value="DISPLAY">DISPLAY</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-stone-500 mb-1">Tag / Name</label>
          <input
            type="text" placeholder="RG-001..."
            value={itemCode} onChange={e => setItemCode(e.target.value)}
            className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
          />
        </div>
        <div className="flex items-end">
          <button
            onClick={() => searchStock()}
            className="w-full py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" /> Filter
          </button>
        </div>
      </div>

      {resultMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold">{resultMsg}</div>
      )}
      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs font-bold">{errorMsg}</div>
      )}

      {/* Multi-select table */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs font-bold cursor-pointer mr-auto">
            <input type="checkbox" checked={items.length > 0 && selectedIds.size === items.length} onChange={toggleAll} />
            Select All ({items.length} items)
          </label>
          <input
            type="text"
            placeholder="Reason (required) e.g. damaged, melted, wrong entry"
            value={reason}
            onChange={e => setReason(e.target.value)}
            className="px-2.5 py-2 border border-stone-300 rounded-lg text-xs w-72"
          />
          <button
            disabled={selectedActive.length === 0}
            onClick={() => runAction('retire')}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" /> Retire Selected ({selectedActive.length})
          </button>
          {isAdmin && (
            <button
              disabled={selectedRetired.length === 0}
              onClick={() => runAction('restore')}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restore Selected ({selectedRetired.length})
            </button>
          )}
        </div>

        <div className="overflow-x-auto max-h-[55vh]">
          <table className="w-full text-xs text-left">
            <thead className="bg-stone-50 text-stone-500 border-b sticky top-0">
              <tr>
                <th className="px-3 py-2 w-10"></th>
                <th className="px-3 py-2">Tag</th>
                <th className="px-3 py-2">Item Name</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2 text-right">Net Wt</th>
                <th className="px-3 py-2">Tray</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Added On</th>
                <th className="px-3 py-2">Retired</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {items.map(it => (
                <tr key={it.id} className={selectedIds.has(it.id) ? 'bg-amber-50' : it.retired_at ? 'bg-stone-50 text-stone-500' : ''}>
                  <td className="px-3 py-2">
                    <input type="checkbox" checked={selectedIds.has(it.id)} onChange={() => toggleOne(it.id)} />
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-amber-900">{it.item_code}</td>
                  <td className="px-3 py-2 font-medium">{it.item_name}</td>
                  <td className="px-3 py-2">{it.category}</td>
                  <td className="px-3 py-2 text-right font-bold">{Number(it.net_wt).toFixed(3)} g</td>
                  <td className="px-3 py-2">{it.tray_location}</td>
                  <td className="px-3 py-2">{it.status}</td>
                  <td className="px-3 py-2 text-stone-500">{it.created_at}</td>
                  <td className="px-3 py-2">
                    {it.retired_at ? (
                      <span className="text-red-700 font-semibold">
                        {it.retired_at} by {it.retired_by}
                        <span className="block font-normal text-stone-500">{it.retired_reason}</span>
                      </span>
                    ) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
