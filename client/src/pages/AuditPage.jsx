import { useState, useEffect, useRef } from 'react';
import {
  Wifi, ScanBarcode, AlertTriangle, CheckCircle2, Printer, MessageCircle,
  Plus, Check, ShieldAlert
} from 'lucide-react';
import { api } from '../lib/api';
import { getShopName } from '../lib/shop';
import { buildWhatsAppUrl } from '../lib/format';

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

export default function AuditPage({ networkInfo, printerSettings = {} }) {
  const [staffName, setStaffName] = useState(() => localStorage.getItem('aj_audit_staff') || 'Staff 1');
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [trayFilter, setTrayFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [summary, setSummary] = useState(null);
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [feedback, setFeedback] = useState(null); // { kind: 'ok'|'conflict'|'err', text }
  const [sseConnected, setSseConnected] = useState(false);
  const [filters, setFilters] = useState({ trays: [], categories: [] });
  const [newTitle, setNewTitle] = useState('');
  const scanRef = useRef(null);

  useEffect(() => {
    localStorage.setItem('aj_audit_staff', staffName);
  }, [staffName]);

  const loadSessionsAndFilters = async () => {
    try {
      const [sessList, f] = await Promise.all([
        api.get('/api/audit/sessions'),
        api.get('/api/stock/filters')
      ]);
      setSessions(sessList);
      setFilters(f);
      const active = sessList.find(s => s.status === 'ACTIVE') || sessList[0];
      if (active && !activeSessionId) {
        setActiveSessionId(active.id);
      }
    } catch {
      // ignore
    }
  };

  const loadSummary = async (sid = activeSessionId, tray = trayFilter, cat = catFilter) => {
    if (!sid) return;
    try {
      const res = await api.get(
        `/api/audit/sessions/${sid}/summary?tray=${encodeURIComponent(tray)}&category=${encodeURIComponent(cat)}`
      );
      setSummary(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSessionsAndFilters();
  }, []);

  useEffect(() => {
    loadSummary(activeSessionId, trayFilter, catFilter);
  }, [activeSessionId, trayFilter, catFilter]);

  // Real-time LAN SSE Sync across all staff devices
  useEffect(() => {
    const es = new EventSource('/api/audit/events');
    es.addEventListener('connected', () => setSseConnected(true));
    es.addEventListener('scan', () => {
      loadSummary(activeSessionId, trayFilter, catFilter);
    });
    es.addEventListener('status_updated', () => {
      loadSummary(activeSessionId, trayFilter, catFilter);
    });
    es.addEventListener('session_created', () => {
      loadSessionsAndFilters();
    });
    es.addEventListener('session_completed', () => {
      loadSessionsAndFilters();
      loadSummary(activeSessionId, trayFilter, catFilter);
    });
    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, [activeSessionId, trayFilter, catFilter]);

  const handleCreateSession = async (e) => {
    e.preventDefault();
    try {
      const created = await api.post('/api/audit/sessions', {
        title: newTitle || `Audit ${new Date().toLocaleDateString()}`,
        tray_filter: trayFilter,
        category_filter: catFilter
      });
      setNewTitle('');
      await loadSessionsAndFilters();
      setActiveSessionId(created.id);
    } catch (err) {
      setFeedback({ kind: 'err', text: err.message });
    }
  };

  const handleScan = async (codeOverride = null, stockIdOverride = null, method = 'BARCODE') => {
    const code = (codeOverride ?? scanCode).trim();
    if (!activeSessionId || (!code && !stockIdOverride)) return;

    try {
      const res = await api.post(`/api/audit/sessions/${activeSessionId}/scan`, {
        item_code: code,
        stock_item_id: stockIdOverride,
        scanned_by: staffName,
        scan_method: method
      });
      setFeedback({
        kind: 'ok',
        text: `Verified: ${res.item.item_code} (${res.item.item_name}) · Scanned by ${staffName}`
      });
      if (!codeOverride && !stockIdOverride) setScanCode('');
      loadSummary();
    } catch (err) {
      if (err.status === 409 && err.data?.conflict) {
        setFeedback({
          kind: 'conflict',
          text: `DUPLICATE LOCK: ${err.data.item?.item_code || code} — ${err.data.error} (${err.data.scanned_at})`
        });
      } else {
        setFeedback({ kind: 'err', text: err.message });
      }
      if (!codeOverride && !stockIdOverride) setScanCode('');
    }
    scanRef.current?.focus();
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
      .map(m => `• ${m.item_code} (${m.tray_location}) - ${Number(m.net_wt).toFixed(3)}g [${m.status}]`)
      .join('\n');
    const txt = `*${getShopName()} — MISSING STOCK SLIP*\nSession: ${summary.session.title}\nMissing: ${summary.totalMissing} / ${summary.totalExpected}\n\n${lines}`;
    window.open(buildWhatsAppUrl('', txt), '_blank');
  };

  const displayedList = showMissingOnly
    ? (summary?.missing || [])
    : [
        ...(summary?.missing || []).map(m => ({ ...m, _isMissing: true })),
        ...(summary?.scanned || []).map(s => ({ ...s, _isMissing: false }))
      ];

  const pct = summary?.totalExpected
    ? Math.round((summary.totalScanned / summary.totalExpected) * 100)
    : 0;

  return (
    <div className="space-y-4">
      {/* Top LAN Sync & Staff Selector Banner */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
            sseConnected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
          }`}>
            <Wifi className="w-3.5 h-3.5" />
            {sseConnected ? 'LAN Real-Time Sync Active' : 'Connecting LAN Sync...'}
          </div>
          {networkInfo?.urls?.[0] && (
            <div className="text-xs text-stone-600 bg-stone-100 px-2.5 py-1 rounded-lg font-mono">
              Staff Phone Wi-Fi URL: <strong>{networkInfo.urls[0]}</strong>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-stone-600">Scanning As:</span>
          {['Staff 1', 'Staff 2', 'Staff 3'].map(st => (
            <button
              key={st}
              onClick={() => setStaffName(st)}
              className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                staffName === st ? 'bg-amber-950 text-amber-50' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
              }`}
            >
              {st}
            </button>
          ))}
          <input
            type="text"
            value={staffName}
            onChange={e => setStaffName(e.target.value)}
            placeholder="Custom Name"
            className="w-28 px-2 py-1.5 border border-stone-300 rounded-lg font-semibold"
          />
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
            {sessions.map(s => (
              <option key={s.id} value={s.id}>
                #{s.id} {s.title} ({s.status})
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
            value={catFilter}
            onChange={e => setCatFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">All Categories</option>
            {(filters.categories || []).map(c => <option key={c} value={c}>{c}</option>)}
          </select>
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
      <div className="bg-white p-4 rounded-xl border-2 border-amber-300 shadow-xs space-y-3">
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
              placeholder={`[${staffName}] Scan barcode or enter Item Code (e.g., RG-001)...`}
              value={scanCode}
              onChange={e => setScanCode(e.target.value.toUpperCase())}
              className="w-full pl-10 pr-4 py-2.5 text-base font-mono font-bold border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm rounded-lg cursor-pointer"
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
              <span>{summary.totalScanned} / {summary.totalExpected} Verified</span>
            </div>
            <div className="w-full h-3 bg-stone-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Object.entries(summary.staffCounts || {}).map(([st, cnt]) => (
                <span key={st} className="px-2 py-0.5 bg-amber-50 border border-amber-200 rounded text-[11px] font-semibold text-amber-900">
                  {st}: {cnt}
                </span>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <div className="text-xs font-bold text-stone-700 mb-2">Tray-Wise Live Progress</div>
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
                const isMissing = !item.scan;
                return (
                  <tr key={item.id} className={isMissing ? 'bg-red-50/40' : 'bg-emerald-50/30'}>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <ItemThumbnail item={item} />
                        <div>
                          <div className="font-mono font-bold text-sm text-stone-900">{item.item_code}</div>
                          <div className="text-[10px] text-stone-500">{item.metal_type}</div>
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
                      {isMissing ? (
                        <button
                          onClick={() => handleScan(item.item_code, item.id, 'MANUAL_MARK_FOUND')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Mark Found
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-100 text-emerald-800 rounded-lg font-bold text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Scanned ({item.scan.scanned_by})
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {displayedList.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-stone-400">
                    {showMissingOnly ? 'Zero missing items! All items in scope are verified.' : 'No items in selected tray/category.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
