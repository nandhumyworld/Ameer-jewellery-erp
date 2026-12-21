import { useEffect, useState, useRef } from 'react';
import { Plus, Printer, Search, Package, Sparkles, ChevronLeft, ChevronRight, Pencil, History, Download, AlertTriangle, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { formatWt, formatINR, exportSheetsToExcel, METALS } from '../lib/format';
import { todayLocal } from '../lib/shop';
import TagPrintModal from '../components/TagPrintModal';
import StockEditModal, { StockHistoryModal } from '../components/StockEditModal';
import PurityInput from '../components/PurityInput';
import AddCategoryModal from '../components/AddCategoryModal';

const EDIT_SHEET_HELP = [
  { Step: 1, What: 'Change the cells you need on the Edit_Stock sheet. Save the file as .xlsx.' },
  { Step: 2, What: 'Do NOT change item_code (the tag number) or row_version. They tell the ERP which item a row is.' },
  { Step: 3, What: 'net_wt and stock_type are for reference only; net weight is worked out from gross - stone.' },
  { Step: 4, What: 'Deleting a row does nothing; items are never removed this way.' },
  { Step: 5, What: 'Excel page > Update existing items > choose the file. Check the preview, then confirm.' },
  { Step: 6, What: 'If an item was changed in the ERP after you exported, that row is held back: export again.' }
];

export default function StockPage({ tagSettings, printerSettings, user }) {
  const canEdit = user?.role === 'ADMIN' || (user?.features || []).includes('STOCK_EDIT');
  const canAddCategory = user?.role === 'ADMIN' || (user?.features || []).includes('CATEGORY_ADD');
  const [addingCategory, setAddingCategory] = useState(false);
  const [form, setForm] = useState({
    stock_type: 'RETAIL',
    metal_type: 'Gold',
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
  const [printItems, setPrintItems] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [historyItem, setHistoryItem] = useState(null);
  const [pieces, setPieces] = useState([{ gross_wt: '', stone_wt: '' }, { gross_wt: '', stone_wt: '' }]);
  const [exporting, setExporting] = useState(false);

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
  const [purityFilter, setPurityFilter] = useState('ALL');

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
      // Category's purity (e.g. 916), else keep what was typed while staying on the same metal.
      purity: c.default_purity || (c.metal_type === f.metal_type ? f.purity : ''),
      va_percent: String(Number(c.default_va_percent) || 0)
    }));
    loadNextCode(c.name);
  };

  // Each category belongs to one metal; the list shows only the chosen metal's categories.
  const metalCategories = categories.filter(c => c.metal_type === form.metal_type);

  const clearCategory = () => setForm(f => ({ ...f, category: '', item_code: '' }));

  const loadCategories = async (selectName = null) => {
    try {
      const list = await api.get('/api/stock/categories');
      setCategories(list);
      const pick = selectName
        ? list.find(c => c.name === selectName)
        : list.find(c => c.metal_type === form.metal_type) || list[0];
      if (pick) applyCategory(pick);
    } catch {
      // ignore
    }
  };

  const handleMetalChange = (metal) => {
    setForm(f => ({ ...f, metal_type: metal, purity: '' }));
    const first = categories.find(c => c.metal_type === metal);
    if (first) applyCategory(first);
    else clearCategory();
  };

  const loadFilters = async () => {
    try {
      const res = await api.get('/api/stock/filters');
      setFilters(res);
    } catch {
      // ignore
    }
  };

  const filterParams = () => ({
    search,
    metal_type: metalFilter,
    status: statusFilter,
    tray_location: trayFilter,
    category: catFilter,
    stock_type: typeFilter,
    purity: purityFilter
  });

  const loadStock = async (targetPage = page) => {
    try {
      const qs = new URLSearchParams({
        ...filterParams(),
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
  }, [search, metalFilter, statusFilter, trayFilter, catFilter, typeFilter, purityFilter]);

  // Excel file for bulk changes: the current filters, tag number first, plus the row version.
  const handleExportForEdit = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams(filterParams());
      const res = await api.get(`/api/stock/export-for-edit?${qs.toString()}`);
      exportSheetsToExcel(
        [{ name: 'Edit_Stock', rows: res.rows }, { name: 'Read_me', rows: EDIT_SHEET_HELP }],
        `Ameer_Stock_Edit_${todayLocal()}.xlsx`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const afterItemSaved = (updated) => {
    setItems(list => list.map(i => (i.id === updated.id ? updated : i)));
    loadFilters();
  };

  const grossNum = parseFloat(form.gross_wt) || 0;
  const stoneNum = parseFloat(form.stone_wt) || 0;
  const netWt = Math.max(0, grossNum - stoneNum);

  const handleCategoryChange = (name) => {
    const c = categories.find(x => x.name === name);
    if (c) applyCategory(c);
  };

  const isPieces = form.stock_type === 'PIECES';
  const setPieceCount = (n) => {
    const count = Math.min(200, Math.max(1, parseInt(n, 10) || 1));
    setPieces(list => Array.from({ length: count }, (_, i) => list[i] || { gross_wt: '', stone_wt: '' }));
  };
  const setPiece = (idx, key, value) => setPieces(list => list.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));
  const piecesTotal = pieces.reduce((sum, p) => sum + (parseFloat(p.gross_wt) || 0), 0);

  const handleSavePieces = async () => {
    const res = await api.post('/api/stock/batch', {
      category: form.category,
      metal_type: form.metal_type,
      item_name: form.item_name,
      purity: form.purity,
      va_percent: parseFloat(form.va_percent) || 0,
      making_charge: parseFloat(form.making_charge) || 0,
      fixed_price: form.fixed_price === '' ? null : parseFloat(form.fixed_price),
      tray_location: form.tray_location,
      pieces: pieces.map(p => ({ gross_wt: parseFloat(p.gross_wt) || 0, stone_wt: parseFloat(p.stone_wt) || 0 }))
    });
    setPrintItems(res.items);
    setForm(f => ({ ...f, item_code: res.nextCode, item_name: '', fixed_price: '' }));
    setPieces(list => list.map(() => ({ gross_wt: '', stone_wt: '' })));
  };

  const handleSaveAndPrint = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    if (isPieces) {
      try {
        await handleSavePieces();
        loadStock(1);
        loadFilters();
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
      return;
    }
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

      {Number(filters.summary?.needs_check) > 0 && (
        <button
          type="button"
          onClick={() => setStatusFilter('NEEDS_CHECK')}
          className="w-full text-left px-4 py-2.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 flex items-center gap-2 cursor-pointer hover:bg-amber-100"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700" />
          <strong>{filters.summary.needs_check} bulk lot(s) need checking</strong>
          <span>(pieces and weight no longer match after a sale). Click to list them.</span>
        </button>
      )}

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
              Bulk Lot (one tag, many pcs)
            </button>
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, stock_type: 'PIECES' }))}
              className={`px-3 py-1 rounded-md font-medium ${form.stock_type === 'PIECES' ? 'bg-amber-500 text-amber-950' : 'text-amber-200'}`}
            >
              Several Pieces (tag each)
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Metal Type</label>
            <select
              value={form.metal_type}
              onChange={e => handleMetalChange(e.target.value)}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 outline-none"
            >
              {METALS.map(m => <option key={m}>{m}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Category</label>
            <div className="flex gap-1">
              <select
                required
                value={form.category}
                onChange={e => handleCategoryChange(e.target.value)}
                className="w-full min-w-0 px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 outline-none"
              >
                {metalCategories.length === 0 && (
                  <option value="">{canAddCategory ? 'No categories - press +' : 'No categories yet'}</option>
                )}
                {metalCategories.map(c => <option key={c.id} value={c.name}>{c.name} ({c.prefix})</option>)}
              </select>
              {canAddCategory && (
                <button
                  type="button"
                  onClick={() => setAddingCategory(true)}
                  title={`Add a ${form.metal_type} category`}
                  className="shrink-0 px-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Purity</label>
            <PurityInput
              metal={form.metal_type}
              value={form.purity}
              onChange={v => setForm(f => ({ ...f, purity: v }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">{isPieces ? 'First Tag (next free)' : 'Auto Item Code'}</label>
            <input
              type="text"
              required={!isPieces}
              readOnly={isPieces}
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

          {!isPieces && <>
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
          </>}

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

          {!isPieces && <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">HUID (6-char)</label>
            <input
              type="text"
              maxLength={10}
              placeholder="A9K2M1"
              value={form.huid}
              onChange={e => setForm(f => ({ ...f, huid: e.target.value.toUpperCase() }))}
              className="w-full px-2.5 py-2 text-sm font-mono border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>}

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

          {isPieces && (
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">How many pieces</label>
              <input
                type="number"
                min="1"
                max="200"
                value={pieces.length}
                onChange={e => setPieceCount(e.target.value)}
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
              {saving ? 'Saving...' : isPieces ? `Save ${pieces.length} Pieces & Print Tags` : 'Save & Print Tag (Enter)'}
            </button>
          </div>
        </div>

        {isPieces && (
          <div className="mx-4 mb-3 border border-amber-200 rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-amber-50 text-xs text-amber-950 flex flex-wrap justify-between gap-2">
              <span>
                Weigh each piece and enter it below. Each piece gets its own tag from the next free numbers
                {form.item_code ? ` (starting ${form.item_code})` : ''}, and all tags print together.
              </span>
              <strong>Total gross: {piecesTotal.toFixed(3)} g</strong>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-stone-50 text-stone-500 border-b">
                  <tr>
                    <th className="px-3 py-1.5 text-left w-16">Piece</th>
                    <th className="px-3 py-1.5 text-left">Gross Wt (g) {form.fixed_price ? '' : '*'}</th>
                    <th className="px-3 py-1.5 text-left">Stone Wt (g)</th>
                    <th className="px-3 py-1.5 text-left">Net</th>
                    <th className="px-3 py-1.5"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {pieces.map((p, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1 font-bold text-stone-600">{idx + 1}</td>
                      <td className="px-3 py-1">
                        <input
                          type="number"
                          step="0.001"
                          min="0"
                          required={!form.fixed_price}
                          value={p.gross_wt}
                          onChange={e => setPiece(idx, 'gross_wt', e.target.value)}
                          className="w-28 px-2 py-1 border border-stone-300 rounded font-semibold"
                        />
                      </td>
                      <td className="px-3 py-1">
                        <input
                          type="number"
                          step="0.001"
                          min="0"
                          value={p.stone_wt}
                          placeholder="0"
                          onChange={e => setPiece(idx, 'stone_wt', e.target.value)}
                          className="w-24 px-2 py-1 border border-stone-300 rounded"
                        />
                      </td>
                      <td className="px-3 py-1 font-bold text-amber-800">
                        {Math.max(0, (parseFloat(p.gross_wt) || 0) - (parseFloat(p.stone_wt) || 0)).toFixed(3)} g
                      </td>
                      <td className="px-3 py-1 text-right">
                        {pieces.length > 1 && (
                          <button type="button" onClick={() => setPieces(list => list.filter((_, i) => i !== idx))} className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer">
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
            {/* Metal filter: Gold / Silver / Imitation */}
            <div className="inline-flex bg-stone-100 rounded-lg p-0.5 text-xs border border-stone-200">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'Gold', label: 'Gold' },
                { id: 'Silver', label: 'Silver' },
                { id: 'Imitation', label: 'Imitation' }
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
                          : m.id === 'Imitation'
                            ? 'bg-rose-700 text-white shadow-xs'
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
              <option value="NEEDS_CHECK">Needs check (lots)</option>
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

            <select
              value={purityFilter}
              onChange={e => setPurityFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white"
            >
              <option value="ALL">All Purity</option>
              {(filters.purities || []).map(p => <option key={p} value={p}>Purity {p}</option>)}
            </select>

            {canEdit && (
              <button
                type="button"
                onClick={handleExportForEdit}
                disabled={exporting}
                title="Download the listed items (all pages) to change them in Excel, then upload on the Excel page"
                className="px-2.5 py-1.5 text-xs font-semibold bg-stone-900 hover:bg-stone-800 text-white rounded-lg flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> {exporting ? 'Exporting...' : 'Export for editing'}
              </button>
            )}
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
                <th className="px-3 py-2.5 text-right">Actions</th>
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
                    {item.lot_check && (
                      <span title={item.lot_check} className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-amber-200 text-amber-950">
                        CHECK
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
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {canEdit && item.status !== 'SOLD' && (
                      <button
                        onClick={() => setEditItem(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 mr-1 bg-white hover:bg-stone-100 text-stone-800 border border-stone-300 rounded-md font-semibold text-[11px] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                    )}
                    {canEdit && (
                      <button
                        onClick={() => setHistoryItem(item)}
                        title="Change history"
                        className="inline-flex items-center px-1.5 py-1 mr-1 hover:bg-stone-100 text-stone-600 border border-stone-200 rounded-md cursor-pointer"
                      >
                        <History className="w-3 h-3" />
                      </button>
                    )}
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

      {editItem && (
        <StockEditModal
          item={editItem}
          categories={categories}
          onClose={() => setEditItem(null)}
          onSaved={afterItemSaved}
          onPrint={it => setPrintItem(it)}
          onHistory={it => setHistoryItem(it)}
        />
      )}
      {addingCategory && (
        <AddCategoryModal
          metal={form.metal_type}
          onClose={() => setAddingCategory(false)}
          onCreated={c => {
            setAddingCategory(false);
            loadCategories(c.name);
          }}
        />
      )}
      {historyItem && <StockHistoryModal item={historyItem} onClose={() => setHistoryItem(null)} />}
      <TagPrintModal item={printItem} tagSettings={tagSettings} printerSettings={printerSettings} onClose={() => setPrintItem(null)} />
      <TagPrintModal items={printItems} tagSettings={tagSettings} printerSettings={printerSettings} onClose={() => setPrintItems(null)} />
    </div>
  );
}
