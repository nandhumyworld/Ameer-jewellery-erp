import { useEffect, useState, useRef } from 'react';
import { Plus, Printer, Search, Package, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../lib/api';
import { formatWt, formatINR } from '../lib/format';
import TagPrintModal from '../components/TagPrintModal';

const METALS = ['Gold 916', 'Gold 18K', 'Gold 24K', 'Silver'];

export default function StockPage({ tagSettings, printerSettings }) {
  const [form, setForm] = useState({
    stock_type: 'RETAIL',
    metal_type: 'Gold 916',
    category: '',
    item_code: '',
    item_name: '',
    gross_wt: '',
    stone_wt: '0',
    quantity: '1',
    va_percent: '0',
    making_charge: '0',
    purity: '',
    fixed_price: '',
    huid: '',
    tray_location: 'MAIN STORE'
  });
  const [categories, setCategories] = useState([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [printItem, setPrintItem] = useState(null);

  // Stock List state (indexed server pagination for 3000+ items)
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [filters, setFilters] = useState({ trays: [], categories: [], summary: {} });
  const [search, setSearch] = useState('');
  const [metalFilter, setMetalFilter] = useState('ALL');
  const [filteredTotals, setFilteredTotals] = useState({ total_pieces: 0, total_gross_wt: 0, total_net_wt: 0 });
  const [statusFilter, setStatusFilter] = useState('AVAILABLE');
  const [trayFilter, setTrayFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const itemNameRef = useRef(null);

  const loadNextCode = async (cat) => {
    if (!cat) return;
    try {
      const res = await api.get(`/api/stock/next-code?category=${encodeURIComponent(cat)}`);
      setForm(f => ({ ...f, item_code: res.nextCode || '' }));
    } catch {
      // ignore
    }
  };

  const applyCategory = (c) => {
    setForm(f => ({
      ...f,
      category: c.name,
      metal_type: c.metal_type || f.metal_type,
      va_percent: String(Number(c.default_va_percent) || 0)
    }));
    loadNextCode(c.name);
  };

  const loadCategories = async () => {
    try {
      const list = await api.get('/api/stock/categories');
      setCategories(list);
      if (list.length) applyCategory(list[0]);
    } catch {
      // ignore
    }
  };

  const loadFilters = async () => {
    try {
      const res = await api.get('/api/stock/filters');
      setFilters(res);
    } catch {
      // ignore
    }
  };

  const loadStock = async (targetPage = page) => {
    try {
      const qs = new URLSearchParams({
        search,
        metal_type: metalFilter,
        status: statusFilter,
        tray_location: trayFilter,
        category: catFilter,
        stock_type: typeFilter,
        page: String(targetPage),
        limit: '50'
      });
      const res = await api.get(`/api/stock?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setFilteredTotals(res.filteredTotals || { total_pieces: 0, total_gross_wt: 0, total_net_wt: 0 });
      setPage(res.page);
      setTotalPages(res.totalPages);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadCategories();
    loadFilters();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => loadStock(1), 150);
    return () => clearTimeout(timer);
  }, [search, metalFilter, statusFilter, trayFilter, catFilter, typeFilter]);

  const grossNum = parseFloat(form.gross_wt) || 0;
  const stoneNum = parseFloat(form.stone_wt) || 0;
  const netWt = Math.max(0, grossNum - stoneNum);

  const handleCategoryChange = (name) => {
    const c = categories.find(x => x.name === name);
    if (c) applyCategory(c);
  };

  const handleSaveAndPrint = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await api.post('/api/stock', {
        ...form,
        gross_wt: parseFloat(form.gross_wt) || 0,
        stone_wt: parseFloat(form.stone_wt) || 0,
        fixed_price: form.fixed_price === '' ? null : parseFloat(form.fixed_price),
        quantity: form.stock_type === 'BULK' ? Math.max(1, parseInt(form.quantity, 10) || 1) : 1,
        va_percent: parseFloat(form.va_percent) || 0,
        making_charge: parseFloat(form.making_charge) || 0
      });
      setPrintItem(res.item);
      setForm(f => ({
        ...f,
        item_code: res.nextCode,
        item_name: '',
        gross_wt: '',
        stone_wt: '0',
        quantity: f.stock_type === 'BULK' ? '10' : '1',
        fixed_price: '',
        huid: ''
      }));
      loadStock(1);
      loadFilters();
      setTimeout(() => itemNameRef.current?.focus(), 100);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Quick Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white p-3.5 rounded-xl border border-stone-200 shadow-xs">
          <div className="text-xs text-stone-500 font-medium">Available Pieces / Lots</div>
          <div className="text-xl font-bold text-stone-900 mt-0.5">{filters.summary?.available_items ?? 0}</div>
        </div>
        <div className="bg-white p-3.5 rounded-xl border border-stone-200 shadow-xs">
          <div className="text-xs text-stone-500 font-medium">Available Gold Net Wt</div>
          <div className="text-xl font-bold text-amber-700 mt-0.5">{formatWt(filters.summary?.available_gold_wt)}</div>
        </div>
        <div className="bg-white p-3.5 rounded-xl border border-stone-200 shadow-xs">
          <div className="text-xs text-stone-500 font-medium">Available Silver Net Wt</div>
          <div className="text-xl font-bold text-slate-700 mt-0.5">{formatWt(filters.summary?.available_silver_wt)}</div>
        </div>
        <div className="bg-white p-3.5 rounded-xl border border-stone-200 shadow-xs">
          <div className="text-xs text-stone-500 font-medium">Total Sold Items</div>
          <div className="text-xl font-bold text-emerald-700 mt-0.5">{filters.summary?.sold_items ?? 0}</div>
        </div>
      </div>

      {/* ONE-STEP QUICK ADD STOCK */}
      <form onSubmit={handleSaveAndPrint} className="bg-white rounded-xl border border-amber-200 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-amber-950 text-amber-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <h2 className="font-bold text-sm">Quick Add Stock & Instant TSC TE244 Tag Print</h2>
          </div>
          <div className="inline-flex bg-amber-900/80 rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, stock_type: 'RETAIL', quantity: '1' }))}
              className={`px-3 py-1 rounded-md font-medium ${form.stock_type === 'RETAIL' ? 'bg-amber-500 text-amber-950' : 'text-amber-200'}`}
            >
              Retail (Tagged Piece)
            </button>
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, stock_type: 'BULK', quantity: '10' }))}
              className={`px-3 py-1 rounded-md font-medium ${form.stock_type === 'BULK' ? 'bg-amber-500 text-amber-950' : 'text-amber-200'}`}
            >
              Bulk / Wholesale (Wt & Qty)
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Metal Type</label>
            <select
              value={form.metal_type}
              onChange={e => setForm(f => ({ ...f, metal_type: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 outline-none"
            >
              {(METALS.includes(form.metal_type) ? METALS : [form.metal_type, ...METALS]).map(m => <option key={m}>{m}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Category</label>
            <select
              value={form.category}
              onChange={e => handleCategoryChange(e.target.value)}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 outline-none"
            >
              {categories.map(c => <option key={c.id} value={c.name}>{c.name} ({c.prefix})</option>)}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Purity</label>
            <input
              type="text"
              placeholder="916 / 925 / 75"
              value={form.purity}
              onChange={e => setForm(f => ({ ...f, purity: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Auto Item Code</label>
            <input
              type="text"
              required
              value={form.item_code}
              onChange={e => setForm(f => ({ ...f, item_code: e.target.value.toUpperCase() }))}
              className="w-full px-2.5 py-2 text-sm font-mono font-bold border border-stone-300 rounded-lg bg-amber-50/40 focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div className="col-span-2 sm:col-span-3">
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Item Name / Design *</label>
            <input
              ref={itemNameRef}
              type="text"
              required
              placeholder="e.g., Casting Peacock Ring / Mango Mala Haram"
              value={form.item_name}
              onChange={e => setForm(f => ({ ...f, item_name: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Gross Wt (g) {form.fixed_price ? '' : '*'}</label>
            <input
              type="number"
              step="0.001"
              min={form.fixed_price ? '0' : '0.001'}
              required={!form.fixed_price}
              placeholder="0.000"
              value={form.gross_wt}
              onChange={e => setForm(f => ({ ...f, gross_wt: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm font-semibold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Stone Wt (g)</label>
            <input
              type="number"
              step="0.001"
              min="0"
              value={form.stone_wt}
              onChange={e => setForm(f => ({ ...f, stone_wt: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Auto Net Wt (g)</label>
            <div className="w-full px-2.5 py-2 text-sm font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
              {netWt.toFixed(3)} g
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">VA %</label>
            <input
              type="number"
              step="0.1"
              min="0"
              value={form.va_percent}
              onChange={e => setForm(f => ({ ...f, va_percent: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Making Charge (₹)</label>
            <input
              type="number"
              step="1"
              min="0"
              value={form.making_charge}
              onChange={e => setForm(f => ({ ...f, making_charge: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Fixed Price (₹, optional)</label>
            <input
              type="number"
              step="1"
              min="0"
              placeholder="by weight"
              value={form.fixed_price}
              onChange={e => setForm(f => ({ ...f, fixed_price: e.target.value }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">HUID (6-char)</label>
            <input
              type="text"
              maxLength={10}
              placeholder="A9K2M1"
              value={form.huid}
              onChange={e => setForm(f => ({ ...f, huid: e.target.value.toUpperCase() }))}
              className="w-full px-2.5 py-2 text-sm font-mono border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Tray Location</label>
            <input
              type="text"
              required
              placeholder="TRAY-A1"
              value={form.tray_location}
              onChange={e => setForm(f => ({ ...f, tray_location: e.target.value.toUpperCase() }))}
              className="w-full px-2.5 py-2 text-sm font-semibold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          {form.stock_type === 'BULK' && (
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">Bulk Qty (Pcs)</label>
              <input
                type="number"
                min="1"
                value={form.quantity}
                onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))}
                className="w-full px-2.5 py-2 text-sm font-bold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
              />
            </div>
          )}

          <div className="col-span-2 sm:col-span-4 lg:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-sm rounded-lg flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save & Print Tag (Enter)'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-4 mb-3 px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">
            {error}
          </div>
        )}
      </form>

      {/* AVAILABLE STOCK LIST */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-amber-700" />
            <h3 className="font-bold text-sm text-stone-800">Inventory Register ({total} items)</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Gold & Silver Only Metal Filter */}
            <div className="inline-flex bg-stone-100 rounded-lg p-0.5 text-xs border border-stone-200">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'Gold', label: 'Gold' },
                { id: 'Silver', label: 'Silver' }
              ].map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMetalFilter(m.id)}
                  className={`px-3 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                    metalFilter === m.id
                      ? m.id === 'Gold'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : m.id === 'Silver'
                          ? 'bg-slate-700 text-white shadow-xs'
                          : 'bg-stone-900 text-white shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search code, name, HUID..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-lg w-52 focus:ring-2 focus:ring-amber-500 outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white"
            >
              <option value="AVAILABLE">Available</option>
              <option value="ALL">All Status</option>
              <option value="SOLD">Sold Out</option>
              <option value="AT_KARIGAR">At Karigar</option>
              <option value="POLISH">Polish</option>
              <option value="DISPLAY">Display</option>
            </select>

            <select
              value={trayFilter}
              onChange={e => setTrayFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white"
            >
              <option value="ALL">All Trays</option>
              {(filters.trays || []).map(t => <option key={t} value={t}>{t}</option>)}
            </select>

            <select
              value={catFilter}
              onChange={e => setCatFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white"
            >
              <option value="ALL">All Categories</option>
              {(filters.categories || []).map(c => <option key={c} value={c}>{c}</option>)}
            </select>

            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white"
            >
              <option value="ALL">Retail + Bulk</option>
              <option value="RETAIL">Retail Only</option>
              <option value="BULK">Bulk Only</option>
            </select>
          </div>
        </div>

        {/* Live Total Weight Summary Banner for Gold / Silver Filter */}
        {(metalFilter === 'Gold' || metalFilter === 'Silver') && (
          <div
            className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-4 ${
              metalFilter === 'Gold'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-slate-100 border-slate-200 text-slate-900'
            }`}
          >
            <div className="font-extrabold text-xs uppercase tracking-wide">
              {metalFilter} Stock Summary ({statusFilter === 'ALL' ? 'All Status' : statusFilter})
            </div>
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <span className="text-stone-500 font-medium">Total {metalFilter} Pieces:</span>{' '}
                <strong className="text-base font-extrabold">{filteredTotals.total_pieces}</strong>
              </div>
              <div>
                <span className="text-stone-500 font-medium">Total {metalFilter} Gross Weight:</span>{' '}
                <strong className="text-base font-extrabold">{Number(filteredTotals.total_gross_wt).toFixed(3)} g</strong>
              </div>
              <div>
                <span className="text-stone-500 font-medium">Total {metalFilter} Net Weight:</span>{' '}
                <strong className="text-base font-extrabold">{Number(filteredTotals.total_net_wt).toFixed(3)} g</strong>
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-stone-50 text-stone-600 font-semibold border-b border-stone-200">
              <tr>
                <th className="px-3 py-2.5">Code</th>
                <th className="px-3 py-2.5">Item Name</th>
                <th className="px-3 py-2.5">Metal / Cat</th>
                <th className="px-3 py-2.5 text-right">Gross</th>
                <th className="px-3 py-2.5 text-right">Stone</th>
                <th className="px-3 py-2.5 text-right">Net Wt</th>
                <th className="px-3 py-2.5 text-right">VA% / MC</th>
                <th className="px-3 py-2.5">HUID</th>
                <th className="px-3 py-2.5">Tray</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Tag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-amber-50/40">
                  <td className="px-3 py-2 font-mono font-bold text-amber-900">
                    {item.item_code}
                    {item.stock_type === 'BULK' && (
                      <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-purple-100 text-purple-800">
                        BULK ×{item.quantity}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-medium text-stone-800">{item.item_name}</td>
                  <td className="px-3 py-2 text-stone-600">
                    {item.metal_type}{item.purity ? ` (${item.purity})` : ''} · {item.category}
                  </td>
                  <td className="px-3 py-2 text-right">{Number(item.gross_wt).toFixed(3)}</td>
                  <td className="px-3 py-2 text-right text-stone-500">{Number(item.stone_wt).toFixed(3)}</td>
                  <td className="px-3 py-2 text-right font-bold text-stone-900">{Number(item.net_wt).toFixed(3)} g</td>
                  <td className="px-3 py-2 text-right text-stone-600">
                    {item.fixed_price
                      ? <span className="font-semibold text-emerald-800">Fixed {formatINR(item.fixed_price)}</span>
                      : <>{item.va_percent}% {item.making_charge > 0 ? `+ ${formatINR(item.making_charge)}` : ''}</>}
                  </td>
                  <td className="px-3 py-2 font-mono text-stone-700">{item.huid || '—'}</td>
                  <td className="px-3 py-2">
                    <span className="px-2 py-0.5 rounded bg-stone-100 text-stone-700 font-medium">{item.tray_location}</span>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        item.status === 'AVAILABLE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.status === 'SOLD'
                            ? 'bg-stone-200 text-stone-600'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => setPrintItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-md font-semibold text-[11px] cursor-pointer"
                    >
                      <Printer className="w-3 h-3" />
                      Re-Print Tag
                    </button>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-stone-400">
                    No matching stock items found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t border-stone-200 bg-stone-50 flex items-center justify-between text-xs text-stone-600">
          <div>Page {page} of {totalPages} ({total} total records)</div>
          <div className="flex items-center gap-1">
            <button
              disabled={page <= 1}
              onClick={() => loadStock(page - 1)}
              className="p-1.5 rounded border border-stone-300 bg-white disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => loadStock(page + 1)}
              className="p-1.5 rounded border border-stone-300 bg-white disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <TagPrintModal item={printItem} tagSettings={tagSettings} printerSettings={printerSettings} onClose={() => setPrintItem(null)} />
    </div>
  );
}
