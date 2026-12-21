import { useState, useEffect, useRef } from 'react';
import {
  Radio, ScanBarcode, AlertTriangle, CheckCircle2, Printer, MessageCircle,
  Plus, Check, ShieldAlert, Flag, Download, X, UserRound
} from 'lucide-react';
import { api } from '../lib/api';
import { useScanAutoSubmit } from '../lib/scanner';
import { getShopName, todayLocal } from '../lib/shop';
import { buildWhatsAppUrl, exportSheetsToExcel } from '../lib/format';

function ItemThumbnail({ item }) {
  if (item.photo_url) {
    return <img src={item.photo_url} alt={item.item_code} className="w-10 h-10 rounded-lg object-cover border border-stone-200" />;
  }
  const initials = (item.category || 'JW').slice(0, 2).toUpperCase();
  return (
    <div className="w-10 h-10 rounded-lg bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs flex items-center justify-center shrink-0">
      {initials}
    </div>
  );
}

const isLot = item => item.stock_type === 'BULK' && Number(item.pieces_needed) > 1;

function downloadMissing(summary) {
  const rows = (summary?.missing || []).map(m => ({
    Tag: m.item_code,
    Name: m.item_name,
    Category: m.category,
    Metal: m.metal_type,
    Purity: m.purity,
    Net_Wt: Number(m.net_wt),
    Tray: m.tray_location,
    Status: m.status,
    Pieces_Expected: m.pieces_needed,
    Pieces_Found: m.pieces_found
  }));
  const title = String(summary?.session?.title || 'Audit').replace(/[^A-Za-z0-9]+/g, '_');
  exportSheetsToExcel([{ name: 'Missing', rows }], `Ameer_Audit_Missing_${title}_${todayLocal()}.xlsx`);
}

export default function AuditPage({ user, printerSettings = {} }) {
  const scannerName = user?.full_name || user?.username || '';
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [trayFilter, setTrayFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [metalFilter, setMetalFilter] = useState('ALL');
  const [categoryList, setCategoryList] = useState([]); // category master, to list a metal's categories
  const [summary, setSummary] = useState(null);
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [feedback, setFeedback] = useState(null); // { kind: 'ok'|'conflict'|'err', text }
  const [sseConnected, setSseConnected] = useState(false);
  const [filters, setFilters] = useState({ trays: [], categories: [] });
  const [newTitle, setNewTitle] = useState('');
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [result, setResult] = useState(null); // summary returned when an audit is completed
  const scanRef = useRef(null);
  const onScanKey = useScanAutoSubmit(() => handleScan());

  const activeSession = sessions.find(s => s.id === activeSessionId) || null;
  const canScan = activeSession?.status === 'ACTIVE';

  const loadSessionsAndFilters = async (preferId = null) => {
    try {
      const [sessList, f, cats] = await Promise.all([
        api.get('/api/audit/sessions'),
        api.get('/api/stock/filters'),
        api.get('/api/stock/categories').catch(() => [])
      ]);
      setSessions(sessList);
      setFilters(f);
      setCategoryList(cats);
      setActiveSessionId(current => {
        if (preferId) return preferId;
        if (current && sessList.some(s => s.id === current)) return current;
        const running = sessList.find(s => s.status === 'ACTIVE') || sessList[0];
        return running ? running.id : null;
      });
    } catch {
      // ignore
    }
  };

  const loadSummary = async (sid = activeSessionId, tray = trayFilter, cat = catFilter, metal = metalFilter) => {
    if (!sid) {
      setSummary(null);
      return;
    }
    try {
      const res = await api.get(
        `/api/audit/sessions/${sid}/summary?tray=${encodeURIComponent(tray)}&category=${encodeURIComponent(cat)}&metal=${encodeURIComponent(metal)}`
      );
      setSummary(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSessionsAndFilters();
  }, []);

  // Opening an audit shows it with the filters it was started with.
  useEffect(() => {
    const s = sessions.find(x => x.id === activeSessionId);
    if (!s) return;
    setTrayFilter(s.tray_filter || 'ALL');
    setMetalFilter(s.metal_filter || 'ALL');
    setCatFilter(s.category_filter || 'ALL');
  }, [activeSessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadSummary(activeSessionId, trayFilter, catFilter, metalFilter);
  }, [activeSessionId, trayFilter, catFilter, metalFilter]);

  // Categories to choose from: the chosen metal's categories, else every category in stock.
  const categoryOptions = metalFilter === 'ALL'
    ? (filters.categories || [])
    : categoryList.filter(c => c.metal_type === metalFilter).map(c => c.name);

  // Live updates: every phone / counter scanning the same audit sees the others' scans.
  useEffect(() => {
    const es = new EventSource('/api/audit/events');
    es.addEventListener('connected', () => setSseConnected(true));
    es.addEventListener('scan', () => loadSummary(activeSessionId, trayFilter, catFilter, metalFilter));
    es.addEventListener('status_updated', () => loadSummary(activeSessionId, trayFilter, catFilter, metalFilter));
    es.addEventListener('session_created', () => loadSessionsAndFilters());
    es.addEventListener('session_completed', () => {
      loadSessionsAndFilters();
      loadSummary(activeSessionId, trayFilter, catFilter, metalFilter);
    });
    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, [activeSessionId, trayFilter, catFilter, metalFilter]);

  const handleCreateSession = async (e) => {
    e.preventDefault();
    try {
      const created = await api.post('/api/audit/sessions', {
        title: newTitle || `Audit ${new Date().toLocaleDateString()}`,
        tray_filter: trayFilter,
        category_filter: catFilter,
        metal_filter: metalFilter
      });
      setNewTitle('');
      setFeedback({ kind: 'ok', text: `Audit "${created.title}" started. Scan the tags now.` });
      await loadSessionsAndFilters(created.id);
      setTimeout(() => scanRef.current?.focus(), 50);
    } catch (err) {
      setFeedback({ kind: 'err', text: err.message });
    }
  };

  const handleScan = async (codeOverride = null, stockIdOverride = null, method = 'BARCODE') => {
    const code = (codeOverride ?? scanCode).trim();
    if (!activeSession) {
      setFeedback({ kind: 'err', text: 'Start an audit first: type a title above and press "Start New Audit".' });
      return;
    }
    if (!canScan) {
      setFeedback({ kind: 'err', text: 'This audit is completed. Start a new audit to scan again.' });
      return;
    }
    if (!code && !stockIdOverride) return;

    try {
      const res = await api.post(`/api/audit/sessions/${activeSessionId}/scan`, {
        item_code: code,
        stock_item_id: stockIdOverride,
        scan_method: method
      });
      const lotText = res.pieces_needed > 1 ? ` · ${res.pieces_found} of ${res.pieces_needed} pieces counted` : '';
      setFeedback({
        kind: 'ok',
        text: `Found: ${res.item.item_code} (${res.item.item_name})${lotText} · by ${res.scan.scanned_by}`
      });
      if (!codeOverride && !stockIdOverride) setScanCode('');
      loadSummary();
    } catch (err) {
      if (err.status === 409 && err.data?.conflict) {
        setFeedback({
          kind: 'conflict',
          text: `${err.data.item?.item_code || code}: ${err.data.error}`
        });
      } else {
        setFeedback({ kind: 'err', text: err.message });
      }
      if (!codeOverride && !stockIdOverride) setScanCode('');
    }
    scanRef.current?.focus();
  };

  const handleComplete = async () => {
    setCompleting(true);
    try {
      const res = await api.post(`/api/audit/sessions/${activeSessionId}/complete`);
      setResult(res);
      setConfirmComplete(false);
      setFeedback(null);
      await loadSessionsAndFilters(activeSessionId);
      loadSummary();
    } catch (err) {
      setConfirmComplete(false);
      setFeedback({ kind: 'err', text: err.message });
    } finally {
      setCompleting(false);
    }
  };

  const handleStatusChange = async (stockId, newStatus) => {
    try {
      await api.patch(`/api/audit/items/${stockId}/status`, { status: newStatus });
      loadSummary();
    } catch (err) {
      setFeedback({ kind: 'err', text: err.message });
    }
  };

  const handleWhatsAppMissing = () => {
    if (!summary) return;
    const lines = summary.missing
      .slice(0, 40)
      .map(m => `• ${m.item_code} (${m.tray_location}) - ${Number(m.net_wt).toFixed(3)}g [${m.status}]${isLot(m) ? ` ${m.pieces_found}/${m.pieces_needed} pcs` : ''}`)
      .join('\n');
    const txt = `*${getShopName()} — MISSING STOCK SLIP*\nAudit: ${summary.session.title}\nMissing: ${summary.totalMissing} / ${summary.totalExpected}\n\n${lines}`;
    window.open(buildWhatsAppUrl('', txt), '_blank');
  };

  const displayedList = showMissingOnly
    ? (summary?.missing || [])
    : [...(summary?.missing || []), ...(summary?.scanned || [])];

  const pct = summary?.totalExpected
    ? Math.round((summary.totalScanned / summary.totalExpected) * 100)
    : 0;
  const hasLots = summary && summary.expectedPieces !== summary.totalExpected;

  return (
    <div className="space-y-4">
      {/* Status bar: live updates + who is scanning */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
          sseConnected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
        }`}>
          <Radio className="w-3.5 h-3.5" />
          {sseConnected ? 'Live updates on: scans from other phones show up here' : 'Connecting live updates...'}
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-stone-700">
          <UserRound className="w-4 h-4 text-stone-500" />
          Scanning as <strong>{scannerName}</strong>
        </div>
      </div>

      {/* Session & Tray Filter Bar */}
      <div className="bg-white p-3.5 rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeSessionId || ''}
            onChange={e => setActiveSessionId(Number(e.target.value))}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg font-bold bg-white"
          >
            {!sessions.length && <option value="">No audits yet</option>}
            {sessions.map(s => (
              <option key={s.id} value={s.id}>
                #{s.id} {s.title} ({s.status === 'ACTIVE' ? 'running' : 'completed'})
              </option>
            ))}
          </select>

          <select
            value={trayFilter}
            onChange={e => setTrayFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">All Trays</option>
            {(filters.trays || []).map(t => <option key={t} value={t}>{t}</option>)}
          </select>

          <select
            value={metalFilter}
            onChange={e => { setMetalFilter(e.target.value); setCatFilter('ALL'); }}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">All Metals</option>
            <option value="Gold">Gold</option>
            <option value="Silver">Silver</option>
            <option value="Imitation">Imitation</option>
          </select>

          <select
            value={catFilter}
            onChange={e => setCatFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">{metalFilter === 'ALL' ? 'All Categories' : `All ${metalFilter} Categories`}</option>
            {catFilter !== 'ALL' && !categoryOptions.includes(catFilter) && <option value={catFilter}>{catFilter}</option>}
            {categoryOptions.map(c => <option key={c} value={c}>{c}</option>)}
          </select>

          {canScan && (
            <button
              type="button"
              onClick={() => setConfirmComplete(true)}
              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" /> Complete Audit
            </button>
          )}
          {activeSession && !canScan && summary && (
            <button
              type="button"
              onClick={() => setResult(summary)}
              className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 font-semibold rounded-lg cursor-pointer"
            >
              View result
            </button>
          )}
        </div>

        <form onSubmit={handleCreateSession} className="flex items-center gap-1.5">
          <input
            type="text"
            placeholder="New Audit Title..."
            value={newTitle}
            onChange={e => setNewTitle(e.target.value)}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg w-40"
          />
          <button
            type="submit"
            className="px-3 py-1.5 bg-stone-900 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Start New Audit
          </button>
        </form>
      </div>

      {/* Barcode Scanner Box */}
      <div className={`bg-white p-4 rounded-xl border-2 shadow-xs space-y-3 ${canScan ? 'border-amber-300' : 'border-stone-200'}`}>
        {!canScan && (
          <div className="px-3 py-2 rounded-lg bg-stone-100 text-stone-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            {!activeSession
              ? 'Start an audit first: type a title above and press "Start New Audit". Then scan the tags here.'
              : `"${activeSession.title}" is completed${activeSession.completed_by ? ` (by ${activeSession.completed_by})` : ''}. Start a new audit to scan again.`}
          </div>
        )}
        <form
          onSubmit={e => {
            e.preventDefault();
            handleScan();
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <ScanBarcode className="w-5 h-5 text-amber-700 absolute left-3 top-3" />
            <input
              ref={scanRef}
              type="text"
              autoFocus
              disabled={!canScan}
              placeholder={canScan ? 'Scan the tag barcode or type the tag number (e.g. P050)...' : 'No running audit'}
              value={scanCode}
              onKeyDown={onScanKey}
              onChange={e => setScanCode(e.target.value.toUpperCase())}
              className="w-full pl-10 pr-4 py-2.5 text-base font-mono font-bold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none disabled:bg-stone-50"
            />
          </div>
          <button
            type="submit"
            disabled={!canScan}
            className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold text-sm rounded-lg cursor-pointer"
          >
            Verify Scan
          </button>
        </form>

        {feedback && (
          <div
            className={`px-4 py-2.5 rounded-lg text-xs font-bold flex items-center gap-2 ${
              feedback.kind === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : feedback.kind === 'conflict'
                  ? 'bg-amber-100 text-amber-950 border-2 border-amber-500'
                  : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {feedback.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Progress & Tray Breakdown */}
      {summary && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-2">
            <div className="flex justify-between text-xs font-bold">
              <span>Audit Progress ({pct}%)</span>
              <span>{summary.totalScanned} / {summary.totalExpected} items found</span>
            </div>
            <div className="w-full h-3 bg-stone-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
            </div>
            {hasLots && (
              <div className="text-[11px] text-stone-600">
                Pieces counted (lots included): <strong>{summary.foundPieces} / {summary.expectedPieces}</strong>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Object.entries(summary.staffCounts || {}).map(([st, cnt]) => (
                <span key={st} className="px-2 py-0.5 bg-amber-50 border border-amber-200 rounded text-[11px] font-semibold text-amber-900">
                  {st}: {cnt}
                </span>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <div className="text-xs font-bold text-stone-700 mb-2">Tray-Wise Progress</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {summary.trayStats.map(ts => (
                <button
                  key={ts.tray}
                  onClick={() => setTrayFilter(trayFilter === ts.tray ? 'ALL' : ts.tray)}
                  className={`p-2 rounded-lg border text-left text-xs cursor-pointer ${
                    trayFilter === ts.tray ? 'border-amber-600 bg-amber-50' : 'border-stone-200 bg-stone-50'
                  }`}
                >
                  <div className="font-bold text-stone-900">{ts.tray}</div>
                  <div className="text-[11px] text-stone-600">
                    <span className="text-emerald-700 font-bold">{ts.scanned}</span> / {ts.total}
                    {ts.missing > 0 && <span className="text-red-600 ml-1">({ts.missing} left)</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Missing Only Red Filter + Action Bar + Table */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowMissingOnly(!showMissingOnly)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border ${
                showMissingOnly
                  ? 'bg-red-600 text-white border-red-700 shadow-sm'
                  : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
              Show Missing Only ({summary?.totalMissing ?? 0})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => downloadMissing(summary)}
              disabled={!summary}
              className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer no-print disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Missing List (.xlsx)
            </button>
            <button
              onClick={() => window.print()}
              title={`Routes to A4 Printer: ${printerSettings.a4_printer_name || 'A4 Laser / Inkjet'}`}
              className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer no-print"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Missing Slip (A4)
            </button>
            <button
              onClick={handleWhatsAppMissing}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer no-print"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp Missing Slip
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-stone-50 text-stone-600 border-b">
              <tr>
                <th className="px-3 py-2.5">Photo & Code</th>
                <th className="px-3 py-2.5">Item Name</th>
                <th className="px-3 py-2.5 text-right">Net Wt</th>
                <th className="px-3 py-2.5">HUID</th>
                <th className="px-3 py-2.5">Tray Location</th>
                <th className="px-3 py-2.5">Location / Status</th>
                <th className="px-3 py-2.5 text-right no-print">Audit Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {displayedList.map(item => {
                const done = item.pieces_found >= item.pieces_needed;
                return (
                  <tr key={item.id} className={done ? 'bg-emerald-50/30' : 'bg-red-50/40'}>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <ItemThumbnail item={item} />
                        <div>
                          <div className="font-mono font-bold text-sm text-stone-900">{item.item_code}</div>
                          <div className="text-[10px] text-stone-500">
                            {item.metal_type}
                            {isLot(item) && <span className="ml-1 font-bold text-purple-800">Lot: {item.pieces_found} of {item.pieces_needed} pcs</span>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-medium text-stone-800">{item.item_name}</td>
                    <td className="px-3 py-2 text-right font-bold">{Number(item.net_wt).toFixed(3)} g</td>
                    <td className="px-3 py-2 font-mono">{item.huid || '—'}</td>
                    <td className="px-3 py-2">
                      <span className="px-2 py-0.5 bg-stone-100 rounded font-semibold">{item.tray_location}</span>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={item.status}
                        onChange={e => handleStatusChange(item.id, e.target.value)}
                        className="px-2 py-1 text-[11px] font-semibold border border-stone-300 rounded bg-white"
                      >
                        <option value="AVAILABLE">Available in Tray</option>
                        <option value="AT_KARIGAR">At Karigar</option>
                        <option value="POLISH">Polish</option>
                        <option value="DISPLAY">Display</option>
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right no-print">
                      {!done && canScan ? (
                        <button
                          onClick={() => handleScan(item.item_code, item.id, 'MANUAL_MARK_FOUND')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {isLot(item) ? 'Mark all found' : 'Mark Found'}
                        </button>
                      ) : done ? (
                        <span className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-100 text-emerald-800 rounded-lg font-bold text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Scanned ({item.scan?.scanned_by})
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-red-700">Missing</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {displayedList.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-stone-400">
                    {!activeSession
                      ? 'No audit yet. Start one above.'
                      : showMissingOnly ? 'Nothing missing. All items in scope are found.' : 'No items in the selected tray/category.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm before closing an audit */}
      {confirmComplete && summary && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-5 space-y-3">
            <h3 className="font-bold text-stone-900">Complete "{summary.session.title}"?</h3>
            <p className="text-sm text-stone-700">
              {summary.totalScanned} of {summary.totalExpected} items found, <strong className="text-red-700">{summary.totalMissing} missing</strong>.
              After completing, no more scans are accepted for this audit. The result stays available.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmComplete(false)} className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer">
                Keep scanning
              </button>
              <button
                onClick={handleComplete}
                disabled={completing}
                className="px-4 py-2 text-sm font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg cursor-pointer"
              >
                {completing ? 'Completing...' : 'Yes, complete audit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Result of a completed audit */}
      {result && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3 bg-emerald-800 text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">Audit result · {result.session.title}</h3>
                <p className="text-xs text-emerald-100">
                  Completed {result.session.completed_at ? new Date(result.session.completed_at).toLocaleString() : ''}
                  {result.session.completed_by ? ` by ${result.session.completed_by}` : ''}
                </p>
              </div>
              <button onClick={() => setResult(null)} className="p-1 rounded-lg hover:bg-emerald-700 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-3 rounded-lg bg-stone-50 border border-stone-200">
                  <div className="text-[11px] text-stone-500">Expected</div>
                  <div className="text-xl font-bold">{result.totalExpected}</div>
                </div>
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-[11px] text-emerald-700">Found</div>
                  <div className="text-xl font-bold text-emerald-800">{result.totalScanned}</div>
                </div>
                <div className="p-3 rounded-lg bg-red-50 border border-red-200">
                  <div className="text-[11px] text-red-700">Missing</div>
                  <div className="text-xl font-bold text-red-700">{result.totalMissing}</div>
                </div>
              </div>
              {result.expectedPieces !== result.totalExpected && (
                <div className="text-xs text-stone-700">Pieces counted (lots included): <strong>{result.foundPieces} / {result.expectedPieces}</strong></div>
              )}
              <div>
                <div className="text-xs font-bold text-stone-700 mb-1">Scanned by each person</div>
                {Object.keys(result.staffCounts || {}).length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(result.staffCounts).map(([st, cnt]) => (
                      <span key={st} className="px-2 py-0.5 bg-amber-50 border border-amber-200 rounded text-[11px] font-semibold text-amber-900">{st}: {cnt}</span>
                    ))}
                  </div>
                ) : <div className="text-xs text-stone-500">Nothing was scanned.</div>}
              </div>
              {result.missing.length > 0 && (
                <div>
                  <div className="text-xs font-bold text-stone-700 mb-1">Missing items</div>
                  <div className="max-h-48 overflow-y-auto border border-stone-200 rounded-lg text-xs divide-y divide-stone-100">
                    {result.missing.map(m => (
                      <div key={m.id} className="px-2.5 py-1.5 flex justify-between gap-2">
                        <span><span className="font-mono font-bold">{m.item_code}</span> · {m.item_name}</span>
                        <span className="text-stone-500 whitespace-nowrap">
                          {m.tray_location}{isLot(m) ? ` · ${m.pieces_found}/${m.pieces_needed} pcs` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-stone-200 flex justify-end gap-2">
              {result.missing.length > 0 && (
                <button
                  onClick={() => downloadMissing(result)}
                  className="px-4 py-2 text-sm font-semibold bg-stone-900 hover:bg-stone-800 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Download missing list
                </button>
              )}
              <button onClick={() => setResult(null)} className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
