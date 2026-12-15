import { useState, useEffect } from 'react';
import { Hammer, Coins, BookOpen, Plus } from 'lucide-react';
import { api } from '../lib/api';
import { todayLocal } from '../lib/shop';
import { formatINR, formatWt } from '../lib/format';

export default function LedgersPage() {
  const [tab, setTab] = useState('KARIGAR'); // KARIGAR | OLDGOLD | CASHBOOK
  const [karigars, setKarigars] = useState([]);
  const [selectedKarigarId, setSelectedKarigarId] = useState(null);
  const [newKarigar, setNewKarigar] = useState({ name: '', phone: '', specialty: '' });
  const [kTxn, setKTxn] = useState({ txn_type: 'ISSUE_GOLD', description: '', gross_wt: '', touch_percent: '99.5', making_amount: '0' });

  const [oldGold, setOldGold] = useState({ rows: [], totals: {} });
  const [cashDate, setCashDate] = useState(() => todayLocal());
  const [cashBook, setCashBook] = useState({ entries: [], opening: 0, receipts: 0, payments: 0, closing: 0 });
  const [cashForm, setCashForm] = useState({ entry_type: 'PAYMENT', category: 'Shop Expense', description: '', amount: '' });

  const loadAll = async () => {
    try {
      const [k, og, cb] = await Promise.all([
        api.get('/api/ledgers/karigars'),
        api.get('/api/ledgers/old-gold'),
        api.get(`/api/ledgers/cash-book?date=${cashDate}`)
      ]);
      setKarigars(k);
      if (k.length && !selectedKarigarId) setSelectedKarigarId(k[0].id);
      setOldGold(og);
      setCashBook(cb);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll();
  }, [cashDate]);

  const handleAddKarigar = async (e) => {
    e.preventDefault();
    if (!newKarigar.name.trim()) return;
    const created = await api.post('/api/ledgers/karigars', newKarigar);
    setNewKarigar({ name: '', phone: '', specialty: '' });
    await loadAll();
    setSelectedKarigarId(created.id);
  };

  const handleAddKarigarTxn = async (e) => {
    e.preventDefault();
    if (!selectedKarigarId) return;
    await api.post(`/api/ledgers/karigars/${selectedKarigarId}/transactions`, kTxn);
    setKTxn({ txn_type: 'ISSUE_GOLD', description: '', gross_wt: '', touch_percent: '99.5', making_amount: '0' });
    loadAll();
  };

  const handleOldGoldStatus = async (id, status) => {
    await api.patch(`/api/ledgers/old-gold/${id}`, { status });
    loadAll();
  };

  const handleAddCashEntry = async (e) => {
    e.preventDefault();
    await api.post('/api/ledgers/cash-book', { ...cashForm, entry_date: cashDate });
    setCashForm({ entry_type: 'PAYMENT', category: 'Shop Expense', description: '', amount: '' });
    loadAll();
  };

  const activeKarigar = karigars.find(k => k.id === selectedKarigarId) || karigars[0];

  return (
    <div className="space-y-4">
      <div className="bg-white p-2 rounded-xl border border-stone-200 shadow-xs flex flex-wrap gap-1.5">
        <button
          onClick={() => setTab('KARIGAR')}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
            tab === 'KARIGAR' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <Hammer className="w-4 h-4" />
          Karigar / Goldsmith Ledger
        </button>
        <button
          onClick={() => setTab('OLDGOLD')}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
            tab === 'OLDGOLD' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <Coins className="w-4 h-4" />
          Old Gold Melting Stock ({formatWt(oldGold.totals?.in_box_net_wt)})
        </button>
        <button
          onClick={() => setTab('CASHBOOK')}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
            tab === 'CASHBOOK' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          Daily Cash Book ({formatINR(cashBook.closing)})
        </button>
      </div>

      {tab === 'KARIGAR' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Karigar List + Add */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
              <div className="px-4 py-3 border-b font-bold text-xs uppercase text-stone-700">Goldsmiths / Karigars</div>
              <div className="divide-y divide-stone-100">
                {karigars.map(k => (
                  <button
                    key={k.id}
                    onClick={() => setSelectedKarigarId(k.id)}
                    className={`w-full px-4 py-3 text-left flex items-center justify-between text-xs cursor-pointer ${
                      activeKarigar?.id === k.id ? 'bg-amber-50 border-l-4 border-amber-600' : 'hover:bg-stone-50'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-stone-900">{k.name}</div>
                      <div className="text-[10px] text-stone-500">{k.specialty || k.phone}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-amber-800">{k.pendingPureWt.toFixed(3)} g pure</div>
                      <div className="text-[10px] text-stone-500">MC Due: {formatINR(k.makingPending)}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleAddKarigar} className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-2.5 text-xs">
              <div className="font-bold text-stone-700">+ Add New Karigar</div>
              <input
                type="text" required placeholder="Karigar Name"
                value={newKarigar.name} onChange={e => setNewKarigar(n => ({ ...n, name: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text" placeholder="Phone"
                  value={newKarigar.phone} onChange={e => setNewKarigar(n => ({ ...n, phone: e.target.value }))}
                  className="px-2.5 py-2 border border-stone-300 rounded-lg"
                />
                <input
                  type="text" placeholder="Specialty (e.g. Chains)"
                  value={newKarigar.specialty} onChange={e => setNewKarigar(n => ({ ...n, specialty: e.target.value }))}
                  className="px-2.5 py-2 border border-stone-300 rounded-lg"
                />
              </div>
              <button type="submit" className="w-full py-2 bg-stone-900 text-white font-bold rounded-lg cursor-pointer">
                Add Karigar
              </button>
            </form>
          </div>

          {/* Selected Karigar Transactions */}
          <div className="lg:col-span-8 space-y-4">
            {activeKarigar && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="bg-white p-3 rounded-xl border border-stone-200">
                    <div className="text-stone-500">Pure Gold Issued</div>
                    <div className="text-base font-bold text-stone-900">{activeKarigar.pureIssued.toFixed(3)} g</div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-stone-200">
                    <div className="text-stone-500">Pure Gold Received</div>
                    <div className="text-base font-bold text-emerald-700">{activeKarigar.pureReceived.toFixed(3)} g</div>
                  </div>
                  <div className="bg-amber-50 p-3 rounded-xl border border-amber-200">
                    <div className="text-amber-900 font-semibold">Pending Gold Balance</div>
                    <div className="text-base font-extrabold text-amber-950">{activeKarigar.pendingPureWt.toFixed(3)} g</div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-stone-200">
                    <div className="text-stone-500">Pending Making (₹)</div>
                    <div className="text-base font-bold text-stone-900">{formatINR(activeKarigar.makingPending)}</div>
                  </div>
                </div>

                <form onSubmit={handleAddKarigarTxn} className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold text-stone-500 mb-1">Entry Type</label>
                    <select
                      value={kTxn.txn_type}
                      onChange={e => setKTxn(t => ({
                        ...t,
                        txn_type: e.target.value,
                        touch_percent: e.target.value === 'ISSUE_GOLD' ? '99.5' : '92.0'
                      }))}
                      className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="ISSUE_GOLD">Issue Pure Gold</option>
                      <option value="RECEIVE_JEWELLERY">Receive Finished Jewellery</option>
                      <option value="MAKING_PAID">Pay Making Charges (Cash)</option>
                    </select>
                  </div>
                  <div className="col-span-2 sm:col-span-4">
                    <label className="block text-[10px] font-semibold text-stone-500 mb-1">Description / Item Note</label>
                    <input
                      type="text" required placeholder="e.g., 24K Bullion for Haram / Finished 32g Attigai"
                      value={kTxn.description}
                      onChange={e => setKTxn(t => ({ ...t, description: e.target.value }))}
                      className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
                    />
                  </div>
                  {kTxn.txn_type !== 'MAKING_PAID' && (
                    <>
                      <div>
                        <label className="block text-[10px] font-semibold text-stone-500 mb-1">Weight (g)</label>
                        <input
                          type="number" step="0.001" required
                          value={kTxn.gross_wt} onChange={e => setKTxn(t => ({ ...t, gross_wt: e.target.value }))}
                          className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-stone-500 mb-1">Touch %</label>
                        <input
                          type="number" step="0.1" required
                          value={kTxn.touch_percent} onChange={e => setKTxn(t => ({ ...t, touch_percent: e.target.value }))}
                          className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-stone-500 mb-1">Auto Pure Wt</label>
                        <div className="px-2.5 py-2 bg-amber-50 border border-amber-200 rounded-lg font-bold text-amber-900">
                          {(((parseFloat(kTxn.gross_wt) || 0) * (parseFloat(kTxn.touch_percent) || 0)) / 100).toFixed(3)} g
                        </div>
                      </div>
                    </>
                  )}
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-500 mb-1">Making (₹)</label>
                    <input
                      type="number"
                      value={kTxn.making_amount} onChange={e => setKTxn(t => ({ ...t, making_amount: e.target.value }))}
                      className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
                    />
                  </div>
                  <div className="col-span-2 flex items-end">
                    <button type="submit" className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg flex items-center justify-center gap-1 cursor-pointer">
                      <Plus className="w-4 h-4" /> Record Entry
                    </button>
                  </div>
                </form>

                <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-stone-50 text-stone-500 border-b">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Description</th>
                        <th className="px-3 py-2 text-right">Gross Wt</th>
                        <th className="px-3 py-2 text-right">Touch %</th>
                        <th className="px-3 py-2 text-right">Pure Wt</th>
                        <th className="px-3 py-2 text-right">Making ₹</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(activeKarigar.transactions || []).map(t => (
                        <tr key={t.id}>
                          <td className="px-3 py-2 text-stone-500">{t.created_at}</td>
                          <td className="px-3 py-2 font-bold">
                            <span className={`px-2 py-0.5 rounded text-[10px] ${
                              t.txn_type === 'ISSUE_GOLD' ? 'bg-amber-100 text-amber-900'
                                : t.txn_type === 'RECEIVE_JEWELLERY' ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-sky-100 text-sky-900'
                            }`}>
                              {t.txn_type}
                            </span>
                          </td>
                          <td className="px-3 py-2">{t.description}</td>
                          <td className="px-3 py-2 text-right">{Number(t.gross_wt).toFixed(3)}</td>
                          <td className="px-3 py-2 text-right">{t.touch_percent}%</td>
                          <td className="px-3 py-2 text-right font-bold">{Number(t.pure_wt).toFixed(3)} g</td>
                          <td className="px-3 py-2 text-right">{formatINR(t.making_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'OLDGOLD' && (
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-stone-900">Old Gold / Silver Melting Stock Ledger</h3>
              <p className="text-xs text-stone-500">Auto-populated from Old Gold Exchange bills.</p>
            </div>
            <div className="flex gap-3 text-xs">
              <div className="bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">
                In Box Net: <strong>{formatWt(oldGold.totals?.in_box_net_wt)}</strong>
              </div>
              <div className="bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">
                In Box Pure: <strong>{formatWt(oldGold.totals?.in_box_pure_wt)}</strong>
              </div>
              <div className="bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">
                Box Value: <strong>{formatINR(oldGold.totals?.in_box_value)}</strong>
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-stone-50 text-stone-500 border-b">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Bill No</th>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2">Metal</th>
                  <th className="px-3 py-2 text-right">Net Wt</th>
                  <th className="px-3 py-2 text-right">Melt %</th>
                  <th className="px-3 py-2 text-right">Pure Wt</th>
                  <th className="px-3 py-2 text-right">Value (₹)</th>
                  <th className="px-3 py-2">Box Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {oldGold.rows.map(r => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 text-stone-500">{r.created_at}</td>
                    <td className="px-3 py-2 font-mono font-bold text-amber-900">{r.bill_no}</td>
                    <td className="px-3 py-2">{r.customer_name}</td>
                    <td className="px-3 py-2">{r.metal_type}</td>
                    <td className="px-3 py-2 text-right">{Number(r.net_wt).toFixed(3)} g</td>
                    <td className="px-3 py-2 text-right">{r.melting_percent}%</td>
                    <td className="px-3 py-2 text-right font-bold">{Number(r.pure_wt).toFixed(3)} g</td>
                    <td className="px-3 py-2 text-right font-bold">{formatINR(r.exchange_value)}</td>
                    <td className="px-3 py-2">
                      <select
                        value={r.status}
                        onChange={e => handleOldGoldStatus(r.id, e.target.value)}
                        className="px-2 py-1 border border-stone-300 rounded bg-white text-[11px] font-semibold"
                      >
                        <option value="IN_BOX">IN_BOX</option>
                        <option value="SENT_FOR_MELT">SENT_FOR_MELT</option>
                        <option value="MELTED">MELTED</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'CASHBOOK' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="bg-white p-3.5 rounded-xl border border-stone-200">
              <div className="text-stone-500">Opening Cash</div>
              <div className="text-lg font-bold">{formatINR(cashBook.opening)}</div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-stone-200">
              <div className="text-stone-500">Receipts (+)</div>
              <div className="text-lg font-bold text-emerald-700">{formatINR(cashBook.receipts)}</div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-stone-200">
              <div className="text-stone-500">Payments (−)</div>
              <div className="text-lg font-bold text-red-600">{formatINR(cashBook.payments)}</div>
            </div>
            <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-200">
              <div className="text-amber-900 font-semibold">Closing Cash Drawer</div>
              <div className="text-lg font-extrabold text-amber-950">{formatINR(cashBook.closing)}</div>
            </div>
          </div>

          <form onSubmit={handleAddCashEntry} className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs">
            <div>
              <label className="block text-[10px] font-semibold text-stone-500 mb-1">Date</label>
              <input type="date" value={cashDate} onChange={e => setCashDate(e.target.value)} className="w-full px-2.5 py-2 border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-stone-500 mb-1">Type</label>
              <select
                value={cashForm.entry_type}
                onChange={e => setCashForm(f => ({ ...f, entry_type: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg bg-white font-semibold"
              >
                <option value="PAYMENT">Payment / Expense</option>
                <option value="RECEIPT">Cash Receipt</option>
                <option value="OPENING">Opening Balance</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-stone-500 mb-1">Category</label>
              <input
                type="text" value={cashForm.category}
                onChange={e => setCashForm(f => ({ ...f, category: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[10px] font-semibold text-stone-500 mb-1">Description *</label>
              <input
                type="text" required placeholder="e.g., Tea/EB Bill / Packaging Boxes"
                value={cashForm.description}
                onChange={e => setCashForm(f => ({ ...f, description: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg"
              />
            </div>
            <div className="flex gap-2 items-end">
              <input
                type="number" required placeholder="₹ Amount"
                value={cashForm.amount}
                onChange={e => setCashForm(f => ({ ...f, amount: e.target.value }))}
                className="w-full px-2.5 py-2 border border-stone-300 rounded-lg font-bold"
              />
              <button type="submit" className="px-3 py-2 bg-amber-600 text-white font-bold rounded-lg shrink-0 cursor-pointer">
                Add
              </button>
            </div>
          </form>

          <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-stone-50 text-stone-500 border-b">
                <tr>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2">Ref</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {cashBook.entries.map(e => (
                  <tr key={e.id}>
                    <td className="px-3 py-2 text-stone-500">{e.created_at}</td>
                    <td className="px-3 py-2 font-bold">{e.entry_type}</td>
                    <td className="px-3 py-2">{e.category}</td>
                    <td className="px-3 py-2">{e.description}</td>
                    <td className="px-3 py-2 font-mono">{e.ref_no}</td>
                    <td className={`px-3 py-2 text-right font-bold ${
                      e.entry_type === 'PAYMENT' ? 'text-red-600' : 'text-emerald-700'
                    }`}>
                      {e.entry_type === 'PAYMENT' ? '-' : '+'}{formatINR(e.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
