import { useState, useEffect } from 'react';
import { ShieldCheck, AlertTriangle, HardDriveDownload, CheckCircle2, Database } from 'lucide-react';
import { api } from '../lib/api';
import { formatINR, formatWt, exportSheetsToExcel } from '../lib/format';

export default function ClosingPage() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tally, setTally] = useState(null);
  const [backups, setBackups] = useState({ files: [], history: [], backupsDir: '' });
  const [actuals, setActuals] = useState({ gold: '', silver: '', oldGold: '', cash: '', notes: '' });
  const [closingMsg, setClosingMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = async (d = date) => {
    try {
      const [t, b] = await Promise.all([
        api.get(`/api/closing/summary?date=${d}`),
        api.get('/api/closing/backups')
      ]);
      setTally(t);
      setBackups(b);
      setActuals({
        gold: String(t.existingClosing?.gold_actual ?? t.gold.expected),
        silver: String(t.existingClosing?.silver_actual ?? t.silver.expected),
        oldGold: String(t.existingClosing?.old_gold_actual ?? t.oldGold.expected),
        cash: String(t.existingClosing?.cash_actual ?? t.cash.expected),
        notes: t.existingClosing?.notes ?? ''
      });
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadData(date);
  }, [date]);

  const handleCloseDayAndBackup = async () => {
    setBusy(true);
    setClosingMsg('');
    try {
      // 1. Save daily closing + create timestamped SQLite .db copy in /backups
      const res = await api.post('/api/closing/close-day', {
        date,
        gold_actual: Number(actuals.gold) || 0,
        silver_actual: Number(actuals.silver) || 0,
        old_gold_actual: Number(actuals.oldGold) || 0,
        cash_actual: Number(actuals.cash) || 0,
        notes: actuals.notes
      });

      // 2. Fetch full DB export and download Excel backup automatically
      const dump = await api.get('/api/excel/export-data?type=full');
      exportSheetsToExcel(
        [
          { name: 'Stock', rows: dump.stock },
          { name: 'Bills', rows: dump.bills },
          { name: 'Bill_Items', rows: dump.bill_items },
          { name: 'Old_Gold', rows: dump.old_gold },
          { name: 'Orders_Advances', rows: dump.orders },
          { name: 'Karigar_Ledger', rows: dump.karigar_txns },
          { name: 'Cash_Book', rows: dump.cash_book }
        ],
        `AURUM_JEWEL_POS_Backup_${date}.xlsx`
      );

      setClosingMsg(`Day Closed! SQLite DB saved to /backups/${res.backupFileName} & Excel Backup downloaded.`);
      loadData(date);
    } catch (err) {
      setClosingMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!tally) return <div className="p-6 text-sm text-stone-500">Loading Night Closing Tally...</div>;

  const cashVar = Number(((parseFloat(actuals.cash) || 0) - tally.cash.expected).toFixed(2));

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-base text-stone-900">5-Minute Daily Night Closing & Auto-Backup</h2>
          <p className="text-xs text-stone-500">
            Reconcile Gold, Silver, Old Gold Box, Unbilled Estimates, and Cash Drawer before locking the day.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="date"
            value={date}
            onChange={e => setDate(e.target.value)}
            className="px-3 py-2 text-xs font-bold border border-stone-300 rounded-lg"
          />
          <button
            onClick={handleCloseDayAndBackup}
            disabled={busy}
            className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-sm rounded-lg flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <HardDriveDownload className="w-4 h-4" />
            {busy ? 'Closing & Backing Up...' : 'Close Day & Backup'}
          </button>
        </div>
      </div>

      {closingMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{closingMsg}</span>
        </div>
      )}

      {/* Unbilled Estimate Slips Alert */}
      {tally.openEstimates.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-950 font-bold text-xs uppercase">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            Unbilled Estimate Slips Alert ({tally.openEstimates.length} Open Estimates)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
            {tally.openEstimates.map(est => (
              <div key={est.id} className="bg-white p-2.5 rounded-lg border border-amber-200 flex justify-between">
                <span><strong>{est.estimate_no}</strong> · {est.customer_name}</span>
                <strong className="text-amber-900">{formatINR(est.net_total)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Metal Weight Reconciliation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { key: 'gold', title: 'Gold Stock (916 / 18K / 24K)', data: tally.gold, color: 'amber' },
          { key: 'silver', title: 'Silver Stock', data: tally.silver, color: 'slate' },
          { key: 'oldGold', title: 'Old Gold Melting Box', data: tally.oldGold, color: 'orange', noSold: true }
        ].map(m => {
          const actualVal = parseFloat(actuals[m.key]) || 0;
          const diff = Number((actualVal - m.data.expected).toFixed(3));
          return (
            <div key={m.key} className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-2.5 text-xs">
              <div className="font-bold text-sm text-stone-900 border-b border-stone-100 pb-2">{m.title}</div>
              <div className="flex justify-between"><span className="text-stone-500">Opening Wt:</span><strong>{formatWt(m.data.opening)}</strong></div>
              <div className="flex justify-between text-emerald-700"><span>+ Added Today:</span><strong>+{formatWt(m.data.added)}</strong></div>
              {!m.noSold && (
                <div className="flex justify-between text-red-600"><span>− Sold Today:</span><strong>-{formatWt(m.data.sold)}</strong></div>
              )}
              <div className="flex justify-between font-bold text-sm border-t border-stone-200 pt-2">
                <span>Expected Closing:</span>
                <span className="text-amber-900">{formatWt(m.data.expected)}</span>
              </div>
              <div className="pt-1">
                <label className="block text-[10px] font-semibold text-stone-500 mb-1">Actual Physical Weight (g)</label>
                <input
                  type="number"
                  step="0.001"
                  value={actuals[m.key]}
                  onChange={e => setActuals(a => ({ ...a, [m.key]: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg font-bold"
                />
              </div>
              <div className={`text-[11px] font-bold ${Math.abs(diff) < 0.005 ? 'text-emerald-700' : 'text-red-600'}`}>
                Variance: {diff >= 0 ? '+' : ''}{diff.toFixed(3)} g
              </div>
            </div>
          );
        })}
      </div>

      {/* Cash Drawer vs Actual Cash + Today's Sales Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-3 text-xs">
          <h3 className="font-bold text-sm text-stone-900 border-b border-stone-100 pb-2">
            Cash Drawer vs. Actual Cash Tally
          </h3>
          <div className="space-y-1.5">
            <div className="flex justify-between"><span>Opening Drawer:</span><strong>{formatINR(tally.cash.opening)}</strong></div>
            <div className="flex justify-between text-emerald-700"><span>+ Cash Receipts (Bills + Advances):</span><strong>+{formatINR(tally.cash.receipts)}</strong></div>
            <div className="flex justify-between text-red-600"><span>− Cash Payments / Expenses:</span><strong>-{formatINR(tally.cash.payments)}</strong></div>
            <div className="flex justify-between font-bold text-sm border-t pt-2">
              <span>Expected Cash in Drawer:</span>
              <span className="text-amber-950">{formatINR(tally.cash.expected)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[10px] font-semibold text-stone-500 mb-1">Actual Cash Counted (₹)</label>
              <input
                type="number"
                value={actuals.cash}
                onChange={e => setActuals(a => ({ ...a, cash: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg font-bold text-sm"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className={`p-2 rounded-lg font-bold text-center border ${
                Math.abs(cashVar) < 1 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
              }`}>
                Cash Diff: {cashVar >= 0 ? '+' : ''}{formatINR(cashVar)}
              </div>
            </div>
          </div>

          <input
            type="text"
            placeholder="Closing Notes / Remarks..."
            value={actuals.notes}
            onChange={e => setActuals(a => ({ ...a, notes: e.target.value }))}
            className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
          />
        </div>

        {/* Saved SQLite Backups on Disk */}
        <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-stone-100 pb-2">
            <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-700" />
              Local /backups Folder ({backups.files.length} SQLite snapshots)
            </h3>
            <span className="text-[11px] text-stone-500 font-mono truncate max-w-[220px]">{backups.backupsDir}</span>
          </div>
          <div className="max-h-52 overflow-y-auto divide-y divide-stone-100">
            {backups.files.map(f => (
              <div key={f.name} className="py-2 flex items-center justify-between">
                <span className="font-mono font-semibold text-stone-800">{f.name}</span>
                <span className="text-stone-500">{(f.sizeBytes / 1024).toFixed(1)} KB</span>
              </div>
            ))}
            {backups.files.length === 0 && (
              <div className="py-6 text-center text-stone-400">
                Click "Close Day & Backup" to save your first timestamped SQLite database backup.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
