import { useEffect, useState } from 'react';
import { Printer, Search, Package, ChevronLeft, ChevronRight, Pencil, History, Download, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { formatWt, formatINR, exportSheetsToExcel } from '../lib/format';
import { todayLocal } from '../lib/shop';
import TagPrintModal from '../components/TagPrintModal';
import StockEditModal, { StockHistoryModal } from '../components/StockEditModal';
import QuickAddStock from '../components/QuickAddStock';

const EDIT_SHEET_HELP = [
  { Step: 1, What: 'Change the cells you need on the Edit_Stock sheet. Save the file as .xlsx.' },
  { Step: 2, What: 'Do NOT change item_code (the tag number) or row_version. They tell the ERP which item a row is.' },
  { Step: 3, What: 'net_wt and stock_type are for reference only; net weight is worked out from gross - stone.' },
  { Step: 4, What: 'Deleting a row does nothing; items are never removed this way.' },
  { Step: 5, What: 'Excel page > Update existing items > choose the file. Check the preview, then confirm.' },
  { Step: 6, What: 'If an item was changed in the ERP after you exported, that row is held back: export again.' },
  { Step: 7, What: 'created_at, last_printed_at and print_count are for reference only (when the tag was made and last sent to the printer). Changing them does nothing.' }
];

export default function StockPage({ printerSettings, user }) {
  const canDesign = user?.role === 'ADMIN' || (user?.features || []).includes('TAG_DESIGNER');
  const canEdit = user?.role === 'ADMIN' || (user?.features || []).includes('STOCK_EDIT');
  const canAddCategory = user?.role === 'ADMIN' || (user?.features || []).includes('CATEGORY_ADD');
  const [categories, setCategories] = useState([]);

  const [error, setError] = useState('');
  const [printItem, setPrintItem] = useState(null);
  const [printItems, setPrintItems] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [historyItem, setHistoryItem] = useState(null);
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

      <QuickAddStock
        canAddCategory={canAddCategory}
        onCategories={setCategories}
        onSaved={saved => {
          setPrintItems(saved);
          loadStock(1);
          loadFilters();
        }}
      />

      {error && (
        <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg font-medium">{error}</div>
      )}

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
                      ? <span className="font-semibold text-emerald-800">{item.metal_type === 'Imitation' ? 'MRP' : 'Fixed'} {formatINR(item.fixed_price)}{item.pricing_mode === 'GRAM_RATE' ? ` (₹${item.sale_rate_per_gram}/g)` : ''}</span>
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
      {historyItem && <StockHistoryModal item={historyItem} onClose={() => setHistoryItem(null)} />}
      <TagPrintModal item={printItem} printerSettings={printerSettings} canDesign={canDesign} onClose={() => setPrintItem(null)} />
      <TagPrintModal items={printItems} printerSettings={printerSettings} canDesign={canDesign} onClose={() => setPrintItems(null)} />
    </div>
  );
}
