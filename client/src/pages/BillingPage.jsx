import { useState, useEffect, useRef } from 'react';
import {
  ScanBarcode, Search, Trash2, Receipt, FileText, Coins, BookmarkCheck,
  History, Printer, MessageCircle, ArrowRightLeft, Plus
} from 'lucide-react';
import { api } from '../lib/api';
import { getShopName } from '../lib/shop';
import { formatINR, getRateForMetal, buildWhatsAppUrl } from '../lib/format';
import { useScanAutoSubmit } from '../lib/scanner';
import ReceiptPrintModal from '../components/ReceiptPrintModal';

export default function BillingPage({ settings, printerSettings }) {
  const [tab, setTab] = useState('POS'); // POS | ORDERS | HISTORY
  const [scanInput, setScanInput] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [cart, setCart] = useState([]);
  const [customer, setCustomer] = useState({ name: 'Walk-in Customer', phone: '', gstin: '' });
  const [discount, setDiscount] = useState(0);

  // Old Gold / Silver Exchange Calculator state
  const [ogDraft, setOgDraft] = useState({
    metal_type: 'Gold',
    description: 'Old 916 Gold Exchange',
    gross_wt: '',
    stone_dust_wt: '0',
    melting_percent: '6',
    rate_per_gram: String(settings.rate_gold_916 || 7450)
  });
  const [oldGoldList, setOldGoldList] = useState([]);

  // Advance Adjustment state
  const [pendingOrders, setPendingOrders] = useState([]);
  const [selectedOrderNo, setSelectedOrderNo] = useState('');
  const [advanceAdjusted, setAdvanceAdjusted] = useState(0);
  const [linkedEstimateId, setLinkedEstimateId] = useState(null);

  // Split Payment
  const [payCash, setPayCash] = useState('');
  const [payUpi, setPayUpi] = useState('');
  const [payCard, setPayCard] = useState('');

  // Orders & History state
  const [orders, setOrders] = useState([]);
  const [orderForm, setOrderForm] = useState({
    customer_name: '',
    customer_phone: '',
    metal_type: 'Gold 916',
    item_description: '',
    estimated_wt: '',
    advance_amount: '',
    payment_mode: 'CASH',
    is_rate_locked: false,
    locked_rate: String(settings.rate_gold_916 || 7450),
    delivery_date: ''
  });
  const [bills, setBills] = useState([]);
  const [estimates, setEstimates] = useState([]);
  const [historySearch, setHistorySearch] = useState('');

  // Print Modal
  const [printModal, setPrintModal] = useState({ open: false, mode: 'INVOICE', data: null });
  const [msg, setMsg] = useState({ type: '', text: '' });
  const scanRef = useRef(null);

  useEffect(() => {
    setOgDraft(d => ({ ...d, rate_per_gram: String(settings.rate_gold_916 || 7450) }));
    setOrderForm(o => ({ ...o, locked_rate: String(settings.rate_gold_916 || 7450) }));
  }, [settings.rate_gold_916]);

  const loadPendingOrders = async () => {
    try {
      const list = await api.get('/api/billing/orders?status=ALL');
      setOrders(list);
      setPendingOrders(list.filter(o => o.status === 'PENDING' || o.status === 'READY'));
    } catch {
      // ignore
    }
  };

  const loadHistory = async () => {
    try {
      const [b, e] = await Promise.all([
        api.get(`/api/billing/bills?search=${encodeURIComponent(historySearch)}`),
        api.get('/api/billing/estimates?status=OPEN')
      ]);
      setBills(b);
      setEstimates(e);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadPendingOrders();
    loadHistory();
  }, []);

  useEffect(() => {
    if (tab === 'HISTORY') loadHistory();
    if (tab === 'ORDERS') loadPendingOrders();
  }, [tab, historySearch]);

  // Live stock search dropdown
  useEffect(() => {
    const q = scanInput.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/api/stock?status=AVAILABLE&search=${encodeURIComponent(q)}&limit=8`);
        setSearchResults(res.items || []);
      } catch {
        setSearchResults([]);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [scanInput]);

  const computeLineTotal = (netWt, rate, va, mc) => {
    const w = Number(netWt) || 0;
    const r = Number(rate) || 0;
    const v = Number(va) || 0;
    const m = Number(mc) || 0;
    return Number((w * (1 + v / 100) * r + m).toFixed(2));
  };

  const addStockToCart = (item) => {
    if (item.status === 'SOLD') {
      setMsg({ type: 'error', text: `${item.item_code} is already SOLD OUT!` });
      return;
    }
    if (cart.some(c => c.stock_item_id === item.id)) {
      setMsg({
        type: 'error',
        text: item.stock_type === 'BULK'
          ? `${item.item_code} is already in the cart. Change its quantity there.`
          : `${item.item_code} is already in the cart.`
      });
      return;
    }
    const isLot = item.stock_type === 'BULK';
    if (isLot && !(Number(item.quantity) > 0)) {
      setMsg({ type: 'error', text: `Lot ${item.item_code} has no pieces left. Check the lot on the Stock page.` });
      return;
    }
    const fixedTag = Number(item.fixed_price) > 0;
    if (String(item.metal_type).startsWith('Imitation') && !fixedTag) {
      setMsg({ type: 'error', text: `${item.item_code} is imitation without a sale price. Set its fixed price on the Stock page.` });
      return;
    }
    const rate = getRateForMetal(item.metal_type, settings, item.purity);
    const qty = 1;
    // A lot starts at one piece of average weight; the actual weight can be typed in the cart.
    const lotQty = Math.max(1, Number(item.quantity) || 1);
    const avgGross = Number((Number(item.gross_wt) / lotQty).toFixed(3));
    const avgNet = Number((Number(item.net_wt) / lotQty).toFixed(3));
    const avgStone = Number((Number(item.stone_wt) / lotQty).toFixed(3));
    const nWt = isLot ? avgNet : item.net_wt;
    const gWt = isLot ? avgGross : item.gross_wt;

    // Fixed-price items (e.g. 92.50 rings) are billed at their price tag, not weight x rate.
    const fixed_price = Number(item.fixed_price) > 0 ? Number(item.fixed_price) : null;
    const line_total = fixed_price ?? computeLineTotal(nWt, rate, item.va_percent, item.making_charge);

    setCart(prev => [
      ...prev,
      {
        stock_item_id: item.id,
        stock_type: item.stock_type,
        max_qty: item.quantity,
        item_code: item.item_code,
        item_name: item.item_name,
        metal_type: item.metal_type,
        purity: item.purity || '',
        category: item.category,
        gross_wt: gWt,
        stone_wt: isLot ? avgStone : item.stone_wt,
        net_wt: nWt,
        avg_gross: avgGross,
        avg_net: avgNet,
        avg_stone: avgStone,
        quantity: qty,
        rate_per_gram: rate,
        va_percent: item.va_percent,
        making_charge: item.making_charge,
        huid: item.huid || '',
        fixed_price,
        line_total
      }
    ]);
    setScanInput('');
    setSearchResults([]);
    setMsg({ type: '', text: '' });
    scanRef.current?.focus();
  };

  const handleBarcodeEnter = async (e) => {
    e?.preventDefault?.();
    const code = scanInput.trim();
    if (!code) return;
    try {
      const item = await api.get(`/api/stock/by-code/${encodeURIComponent(code)}`);
      addStockToCart(item);
    } catch {
      if (searchResults.length > 0) {
        addStockToCart(searchResults[0]);
      } else {
        setMsg({ type: 'error', text: `Item code "${code}" not found in available stock` });
      }
    }
  };

  // A scanner without the Enter suffix still adds the item as soon as the tag is in.
  const onScanKey = useScanAutoSubmit(() => handleBarcodeEnter());

  const updateCartItem = (idx, patch) => {
    setCart(prev =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next = { ...it, ...patch };
        if (next.stock_type === 'BULK') {
          if ('quantity' in patch) {
            // New piece count: start from the average weight; type the real weight after.
            const q = Math.min(Math.max(1, parseInt(patch.quantity, 10) || 1), Number(it.max_qty) || 1);
            next.quantity = q;
            const per = k => (it[`avg_${k}`] ?? (Number(it[`${k}_wt`]) || 0) / (Number(it.quantity) || 1));
            next.gross_wt = Number((per('gross') * q).toFixed(3));
            next.net_wt = Number((per('net') * q).toFixed(3));
            next.stone_wt = Number((per('stone') * q).toFixed(3));
          } else if ('gross_wt' in patch) {
            next.net_wt = Number(Math.max(0, (Number(patch.gross_wt) || 0) - (Number(it.stone_wt) || 0)).toFixed(3));
          } else if ('net_wt' in patch) {
            next.gross_wt = Number(((Number(patch.net_wt) || 0) + (Number(it.stone_wt) || 0)).toFixed(3));
          }
        }
        const pieces = next.stock_type === 'BULK' ? Number(next.quantity) || 1 : 1;
        next.line_total = next.fixed_price != null
          ? Number(((Number(next.fixed_price) || 0) * pieces).toFixed(2))
          : computeLineTotal(next.net_wt, next.rate_per_gram, next.va_percent, next.making_charge);
        return next;
      })
    );
  };

  // Old Gold Calculation: (Gross - Stone/Dust) * (1 - Melting%/100) * Rate
  const ogGross = parseFloat(ogDraft.gross_wt) || 0;
  const ogStone = parseFloat(ogDraft.stone_dust_wt) || 0;
  const ogNet = Math.max(0, Number((ogGross - ogStone).toFixed(3)));
  const ogMelt = parseFloat(ogDraft.melting_percent) || 0;
  const ogPure = Number((ogNet * (1 - ogMelt / 100)).toFixed(3));
  const ogRate = parseFloat(ogDraft.rate_per_gram) || 0;
  const ogValue = Math.round(ogPure * ogRate);

  const addOldGold = () => {
    if (ogGross <= 0 || ogValue <= 0) return;
    setOldGoldList(prev => [
      ...prev,
      {
        metal_type: ogDraft.metal_type,
        description: ogDraft.description || `Old ${ogDraft.metal_type}`,
        gross_wt: ogGross,
        stone_dust_wt: ogStone,
        net_wt: ogNet,
        melting_percent: ogMelt,
        pure_wt: ogPure,
        rate_per_gram: ogRate,
        exchange_value: ogValue
      }
    ]);
    setOgDraft(d => ({ ...d, gross_wt: '', stone_dust_wt: '0' }));
  };

  const handleSelectAdvance = (orderNo) => {
    setSelectedOrderNo(orderNo);
    const ord = pendingOrders.find(o => o.order_no === orderNo);
    if (ord) {
      setAdvanceAdjusted(ord.advance_amount);
      if (customer.name === 'Walk-in Customer') {
        setCustomer(c => ({ ...c, name: ord.customer_name, phone: ord.customer_phone }));
      }
    } else {
      setAdvanceAdjusted(0);
    }
  };

  // Totals Calculation (Estimate Bill — Zero GST)
  const subtotal = Number(cart.reduce((s, i) => s + (Number(i.line_total) || 0), 0).toFixed(2));
  const discNum = Number(parseFloat(discount) || 0);
  const grandTotal = Math.max(0, Number((subtotal - discNum).toFixed(2)));
  const oldGoldTotal = oldGoldList.reduce((s, o) => s + o.exchange_value, 0);
  const netPayable = Math.max(0, Number((grandTotal - oldGoldTotal - (Number(advanceAdjusted) || 0)).toFixed(2)));

  const paidNow = (parseFloat(payCash) || 0) + (parseFloat(payUpi) || 0) + (parseFloat(payCard) || 0);
  const creditBalance = Math.max(0, Number((netPayable - paidNow).toFixed(2)));

  const fillFullCash = () => {
    setPayCash(String(netPayable));
    setPayUpi('0');
    setPayCard('0');
  };

  const fillFullUpi = () => {
    setPayCash('0');
    setPayUpi(String(netPayable));
    setPayCard('0');
  };

  const handleSaveEstimateBill = async () => {
    if (!cart.length) return setMsg({ type: 'error', text: 'Add items to generate Estimate Bill' });
    try {
      const res = await api.post('/api/billing/bills', {
        customer_name: customer.name,
        customer_phone: customer.phone,
        customer_gstin: '',
        items: cart,
        discount: discNum,
        old_gold_items: oldGoldList,
        advance_order_no: selectedOrderNo,
        advance_adjusted: Number(advanceAdjusted) || 0,
        pay_cash: parseFloat(payCash) || 0,
        pay_upi: parseFloat(payUpi) || 0,
        pay_card: parseFloat(payCard) || 0,
        pay_old_gold: oldGoldTotal,
        pay_credit: creditBalance,
        estimate_id: linkedEstimateId
      });

      setPrintModal({ open: true, mode: 'ESTIMATE_BILL', data: res });
      // Reset POS for next customer
      setCart([]);
      setOldGoldList([]);
      setCustomer({ name: 'Walk-in Customer', phone: '', gstin: '' });
      setDiscount(0);
      setSelectedOrderNo('');
      setAdvanceAdjusted(0);
      setLinkedEstimateId(null);
      setPayCash('');
      setPayUpi('');
      setPayCard('');
      setMsg({ type: 'success', text: `Estimate Bill ${res.bill_no} saved & stock deducted!` });
      loadPendingOrders();
      loadHistory();
    } catch (err) {
      setMsg({ type: 'error', text: err.message });
    }
  };

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    try {
      const created = await api.post('/api/billing/orders', orderForm);
      setPrintModal({ open: true, mode: 'ADVANCE', data: created });
      setOrderForm({
        customer_name: '',
        customer_phone: '',
        metal_type: 'Gold 916',
        item_description: '',
        estimated_wt: '',
        advance_amount: '',
        payment_mode: 'CASH',
        is_rate_locked: false,
        locked_rate: String(settings.rate_gold_916 || 7450),
        delivery_date: ''
      });
      loadPendingOrders();
    } catch (err) {
      setMsg({ type: 'error', text: err.message });
    }
  };

  const loadEstimateIntoPos = (est) => {
    setCart(est.items || []);
    setCustomer({ name: est.customer_name || 'Walk-in Customer', phone: est.customer_phone || '', gstin: '' });
    setLinkedEstimateId(est.id);
    setTab('POS');
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation inside Billing */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-xl border border-stone-200 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setTab('POS')}
            className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'POS' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <ScanBarcode className="w-4 h-4" />
            Estimate Bill POS
          </button>
          <button
            onClick={() => setTab('ORDERS')}
            className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'ORDERS' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <BookmarkCheck className="w-4 h-4" />
            Orders & Advance Booking ({pendingOrders.length})
          </button>
          <button
            onClick={() => setTab('HISTORY')}
            className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'HISTORY' ? 'bg-amber-950 text-amber-50' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <History className="w-4 h-4" />
            Estimate Bill History & Reprint
          </button>
        </div>

        {msg.text && (
          <div
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              msg.type === 'error' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            {msg.text}
          </div>
        )}
      </div>

      {tab === 'POS' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* LEFT: Scanner, Cart, Old Gold Calculator */}
          <div className="xl:col-span-8 space-y-4">
            {/* Barcode Scanner & Item Search */}
            <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-xs relative">
              <form onSubmit={handleBarcodeEnter} className="flex gap-2">
                <div className="relative flex-1">
                  <ScanBarcode className="w-5 h-5 text-amber-700 absolute left-3 top-2.5" />
                  <input
                    ref={scanRef}
                    type="text"
                    autoFocus
                    placeholder="Scan Barcode or Type Item Code / Name (e.g., RG-001) & press Enter..."
                    value={scanInput}
                    onKeyDown={onScanKey}
                    onChange={e => setScanInput(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 text-sm font-medium border border-stone-300 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm rounded-lg cursor-pointer"
                >
                  Add
                </button>
              </form>

              {searchResults.length > 0 && (
                <div className="absolute left-4 right-4 top-16 z-30 bg-white border border-stone-300 rounded-xl shadow-xl max-h-64 overflow-y-auto divide-y divide-stone-100">
                  {searchResults.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => addStockToCart(item)}
                      className="w-full px-4 py-2.5 text-left hover:bg-amber-50 flex items-center justify-between text-xs cursor-pointer"
                    >
                      <div>
                        <span className="font-mono font-bold text-amber-900">{item.item_code}</span>
                        <span className="mx-2 font-semibold text-stone-800">{item.item_name}</span>
                        <span className="text-stone-500">({item.metal_type}{item.purity ? ` ${item.purity}` : ''} · {item.tray_location})</span>
                      </div>
                      <div className="font-bold text-stone-900">
                        {Number(item.net_wt).toFixed(3)} g · VA {item.va_percent}%
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Cart Items Table */}
            <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
              <div className="px-4 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between">
                <span className="font-bold text-xs text-stone-700 uppercase">Billing Cart ({cart.length} items)</span>
                {linkedEstimateId && (
                  <span className="text-[11px] bg-amber-100 text-amber-900 px-2 py-0.5 rounded font-semibold">
                    Converting Estimate #{linkedEstimateId}
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-stone-50 text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="px-3 py-2 text-left">Item</th>
                      <th className="px-2 py-2 text-right">Net Wt (g)</th>
                      <th className="px-2 py-2 text-right">Rate/g (₹)</th>
                      <th className="px-2 py-2 text-right">VA %</th>
                      <th className="px-2 py-2 text-right">MC (₹)</th>
                      <th className="px-3 py-2 text-right">Amount (₹)</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {cart.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2">
                          <div className="font-bold text-stone-900">
                            <span className="font-mono text-amber-800">{it.item_code}</span> · {it.item_name}
                          </div>
                          <div className="text-[10px] text-stone-500">
                            {it.metal_type}{it.purity ? ` ${it.purity}` : ''} · G:{Number(it.gross_wt).toFixed(3)}g {it.huid ? `· HUID:${it.huid}` : ''}
                          </div>
                          {it.stock_type === 'BULK' && (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-purple-900">
                              <label className="flex items-center gap-1">
                                Pieces
                                <input
                                  type="number"
                                  min="1"
                                  max={it.max_qty}
                                  value={it.quantity}
                                  onChange={e => updateCartItem(idx, { quantity: e.target.value })}
                                  className="w-14 px-1 py-0.5 text-right border border-purple-300 rounded font-bold"
                                />
                                <span className="text-stone-500">of {it.max_qty}</span>
                              </label>
                              <label className="flex items-center gap-1">
                                Gross (weighed)
                                <input
                                  type="number"
                                  step="0.001"
                                  min="0"
                                  value={it.gross_wt}
                                  onChange={e => updateCartItem(idx, { gross_wt: parseFloat(e.target.value) || 0 })}
                                  className="w-20 px-1 py-0.5 text-right border border-purple-300 rounded font-bold"
                                />
                                g
                              </label>
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            step="0.001"
                            value={it.net_wt}
                            onChange={e => updateCartItem(idx, { net_wt: parseFloat(e.target.value) || 0 })}
                            className="w-20 px-1.5 py-1 text-right border border-stone-300 rounded font-semibold"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            value={it.rate_per_gram}
                            onChange={e => updateCartItem(idx, { rate_per_gram: parseFloat(e.target.value) || 0 })}
                            className="w-20 px-1.5 py-1 text-right border border-stone-300 rounded"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            step="0.5"
                            value={it.va_percent}
                            onChange={e => updateCartItem(idx, { va_percent: parseFloat(e.target.value) || 0 })}
                            className="w-16 px-1.5 py-1 text-right border border-stone-300 rounded"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            value={it.making_charge}
                            onChange={e => updateCartItem(idx, { making_charge: parseFloat(e.target.value) || 0 })}
                            className="w-16 px-1.5 py-1 text-right border border-stone-300 rounded"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-stone-900">
                          {it.fixed_price != null ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="text-[10px] font-semibold text-emerald-700">
                                Fixed price{it.stock_type === 'BULK' && it.quantity > 1 ? ` × ${it.quantity} = ${formatINR(it.line_total)}` : ''}
                              </span>
                              <input
                                type="number"
                                step="1"
                                value={it.fixed_price}
                                onChange={e => updateCartItem(idx, { fixed_price: parseFloat(e.target.value) || 0 })}
                                className="w-24 px-1.5 py-1 text-right border border-emerald-300 rounded font-bold"
                              />
                            </div>
                          ) : formatINR(it.line_total)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            onClick={() => setCart(prev => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {cart.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-stone-400">
                          Scan a barcode or search an item code above to begin billing.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* BUILT-IN OLD GOLD / SILVER EXCHANGE CALCULATOR */}
            <div className="bg-white rounded-xl border border-stone-200 shadow-xs p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-amber-700" />
                  <h3 className="font-bold text-xs uppercase text-stone-800">
                    Old Gold / Silver Exchange Calculator (Auto-adds to Old Gold Melting Stock)
                  </h3>
                </div>
                {oldGoldList.length > 0 && (
                  <span className="text-xs font-bold text-amber-800">
                    Exchange Total: {formatINR(oldGoldTotal)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Metal</label>
                  <select
                    value={ogDraft.metal_type}
                    onChange={e => {
                      const m = e.target.value;
                      setOgDraft(d => ({
                        ...d,
                        metal_type: m,
                        rate_per_gram: String(m === 'Silver' ? settings.rate_silver || 96 : settings.rate_gold_916 || 7450)
                      }));
                    }}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded-lg bg-white"
                  >
                    <option value="Gold">Old Gold</option>
                    <option value="Silver">Old Silver</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Gross Wt (g)</label>
                  <input
                    type="number"
                    step="0.001"
                    placeholder="0.000"
                    value={ogDraft.gross_wt}
                    onChange={e => setOgDraft(d => ({ ...d, gross_wt: e.target.value }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Stone/Dust (g)</label>
                  <input
                    type="number"
                    step="0.001"
                    value={ogDraft.stone_dust_wt}
                    onChange={e => setOgDraft(d => ({ ...d, stone_dust_wt: e.target.value }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Melting %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={ogDraft.melting_percent}
                    onChange={e => setOgDraft(d => ({ ...d, melting_percent: e.target.value }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-500 mb-1">Rate/g (₹)</label>
                  <input
                    type="number"
                    value={ogDraft.rate_per_gram}
                    onChange={e => setOgDraft(d => ({ ...d, rate_per_gram: e.target.value }))}
                    className="w-full px-2 py-1.5 border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={addOldGold}
                    className="w-full py-1.5 px-3 bg-stone-900 hover:bg-stone-800 text-white font-bold rounded-lg cursor-pointer"
                  >
                    + Add ({formatINR(ogValue)})
                  </button>
                </div>
              </div>

              {ogGross > 0 && (
                <div className="text-[11px] text-stone-600 bg-amber-50/70 px-3 py-1.5 rounded border border-amber-200">
                  Net: <strong>{ogNet.toFixed(3)} g</strong> · Less Melting {ogMelt}% → Pure/Melted Wt: <strong>{ogPure.toFixed(3)} g</strong> × ₹{ogRate} = <strong className="text-amber-900">{formatINR(ogValue)}</strong>
                </div>
              )}

              {oldGoldList.length > 0 && (
                <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg text-xs">
                  {oldGoldList.map((og, idx) => (
                    <div key={idx} className="px-3 py-1.5 flex items-center justify-between">
                      <span>
                        <strong>{og.metal_type}</strong> · G:{og.gross_wt}g − S:{og.stone_dust_wt}g − {og.melting_percent}% melt = <strong>{og.pure_wt}g</strong> @ ₹{og.rate_per_gram}
                      </span>
                      <div className="flex items-center gap-2">
                        <strong className="text-amber-800">-{formatINR(og.exchange_value)}</strong>
                        <button
                          onClick={() => setOldGoldList(prev => prev.filter((_, i) => i !== idx))}
                          className="text-red-500 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Customer, Advance Adjust, Totals, Split Pay & Print */}
          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-stone-200 shadow-xs p-4 space-y-3">
              <div className="font-bold text-xs uppercase text-stone-700">Customer & Advance Adjustment</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <input
                  type="text"
                  placeholder="Customer Name"
                  value={customer.name}
                  onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))}
                  className="px-2.5 py-2 border border-stone-300 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="WhatsApp / Mobile"
                  value={customer.phone}
                  onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))}
                  className="px-2.5 py-2 border border-stone-300 rounded-lg"
                />
              </div>

              {/* 1-Click Adjust Advance */}
              <div className="bg-emerald-50/70 p-2.5 rounded-lg border border-emerald-200 space-y-1.5 text-xs">
                <label className="block font-bold text-emerald-900">1-Click Adjust Advance Booking</label>
                <select
                  value={selectedOrderNo}
                  onChange={e => handleSelectAdvance(e.target.value)}
                  className="w-full px-2 py-1.5 border border-emerald-300 rounded bg-white"
                >
                  <option value="">-- No Advance Linked --</option>
                  {pendingOrders.map(o => (
                    <option key={o.id} value={o.order_no}>
                      {o.order_no} · {o.customer_name} ({formatINR(o.advance_amount)})
                    </option>
                  ))}
                </select>
              </div>

              {/* Totals Summary */}
              <div className="border-t border-stone-200 pt-3 space-y-1.5 text-xs">
                <div className="flex justify-between"><span>Subtotal:</span><span className="font-semibold">{formatINR(subtotal)}</span></div>
                <div className="flex items-center justify-between">
                  <span>Discount (₹):</span>
                  <input
                    type="number"
                    min="0"
                    value={discount}
                    onChange={e => setDiscount(e.target.value)}
                    className="w-24 px-2 py-1 text-right border border-stone-300 rounded"
                  />
                </div>
                <div className="flex justify-between font-bold text-sm border-t border-stone-200 pt-1.5">
                  <span>Estimate Total:</span><span>{formatINR(grandTotal)}</span>
                </div>
                {oldGoldTotal > 0 && (
                  <div className="flex justify-between text-amber-800 font-semibold">
                    <span>Less Old Gold:</span><span>-{formatINR(oldGoldTotal)}</span>
                  </div>
                )}
                {advanceAdjusted > 0 && (
                  <div className="flex justify-between text-emerald-800 font-semibold">
                    <span>Less Advance ({selectedOrderNo}):</span><span>-{formatINR(advanceAdjusted)}</span>
                  </div>
                )}
                <div className="flex justify-between text-lg font-extrabold text-amber-950 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                  <span>Net Payable:</span>
                  <span>{formatINR(netPayable)}</span>
                </div>
              </div>

              {/* Split Payment */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs uppercase text-stone-700">Split Payment</span>
                  <div className="flex gap-1 text-[11px]">
                    <button type="button" onClick={fillFullCash} className="px-2 py-0.5 bg-stone-100 hover:bg-stone-200 rounded font-semibold cursor-pointer">Full Cash</button>
                    <button type="button" onClick={fillFullUpi} className="px-2 py-0.5 bg-sky-100 hover:bg-sky-200 text-sky-900 rounded font-semibold cursor-pointer">Full GPay</button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-stone-500">Cash (₹)</label>
                    <input type="number" value={payCash} onChange={e => setPayCash(e.target.value)} className="w-full px-2 py-1.5 border border-stone-300 rounded" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500">GPay / UPI (₹)</label>
                    <input type="number" value={payUpi} onChange={e => setPayUpi(e.target.value)} className="w-full px-2 py-1.5 border border-stone-300 rounded" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500">Card (₹)</label>
                    <input type="number" value={payCard} onChange={e => setPayCard(e.target.value)} className="w-full px-2 py-1.5 border border-stone-300 rounded" />
                  </div>
                </div>
                {creditBalance > 0 && (
                  <div className="text-xs font-bold text-red-700 bg-red-50 px-2.5 py-1.5 rounded border border-red-200 flex justify-between">
                    <span>Credit Balance Due:</span>
                    <span>{formatINR(creditBalance)}</span>
                  </div>
                )}
              </div>

              {/* Action Button */}
              <div className="grid grid-cols-1 gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleSaveEstimateBill}
                  className="w-full py-3 bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm rounded-lg flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <Receipt className="w-4 h-4" />
                  Save & Print Estimate Bill (80mm)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'ORDERS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleCreateOrder} className="lg:col-span-5 bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-3">
            <h3 className="font-bold text-sm text-stone-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-amber-700" />
              New Customer Order / Advance Booking
            </h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <input
                type="text" required placeholder="Customer Name *"
                value={orderForm.customer_name}
                onChange={e => setOrderForm(o => ({ ...o, customer_name: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg"
              />
              <input
                type="text" required placeholder="Mobile / WhatsApp *"
                value={orderForm.customer_phone}
                onChange={e => setOrderForm(o => ({ ...o, customer_phone: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg"
              />
              <select
                value={orderForm.metal_type}
                onChange={e => setOrderForm(o => ({ ...o, metal_type: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg bg-white"
              >
                <option>Gold 916</option>
                <option>Gold 18K</option>
                <option>Silver</option>
              </select>
              <input
                type="number" step="0.001" placeholder="Est. Wt (g)"
                value={orderForm.estimated_wt}
                onChange={e => setOrderForm(o => ({ ...o, estimated_wt: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg"
              />
              <input
                type="text" required placeholder="Order Item Description *"
                value={orderForm.item_description}
                onChange={e => setOrderForm(o => ({ ...o, item_description: e.target.value }))}
                className="col-span-2 px-2.5 py-2 border border-stone-300 rounded-lg"
              />
              <input
                type="number" required placeholder="Advance Amount (₹) *"
                value={orderForm.advance_amount}
                onChange={e => setOrderForm(o => ({ ...o, advance_amount: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg font-bold"
              />
              <select
                value={orderForm.payment_mode}
                onChange={e => setOrderForm(o => ({ ...o, payment_mode: e.target.value }))}
                className="px-2.5 py-2 border border-stone-300 rounded-lg bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="UPI">GPay / UPI</option>
                <option value="CARD">Card</option>
              </select>
              <div>
                <label className="block text-[10px] text-stone-500 mb-0.5">Delivery Date</label>
                <input
                  type="date"
                  value={orderForm.delivery_date}
                  onChange={e => setOrderForm(o => ({ ...o, delivery_date: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg"
                />
              </div>
              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2 bg-amber-50 px-2.5 py-2 rounded-lg border border-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={orderForm.is_rate_locked}
                    onChange={e => setOrderForm(o => ({ ...o, is_rate_locked: e.target.checked }))}
                  />
                  <span className="font-semibold text-amber-900">Lock Rate</span>
                </label>
              </div>
              {orderForm.is_rate_locked && (
                <div className="col-span-2">
                  <label className="block text-[10px] text-stone-500 mb-0.5">Locked Rate / g (₹)</label>
                  <input
                    type="number"
                    value={orderForm.locked_rate}
                    onChange={e => setOrderForm(o => ({ ...o, locked_rate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-amber-300 rounded-lg font-bold"
                  />
                </div>
              )}
            </div>
            <button type="submit" className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg cursor-pointer">
              Save Advance & Print 80mm Receipt
            </button>
          </form>

          <div className="lg:col-span-7 bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-200 font-bold text-xs uppercase text-stone-700">
              Customer Orders & Advance Register
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-stone-50 text-stone-500 border-b">
                  <tr>
                    <th className="px-3 py-2">Order No</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Item & Rate Lock</th>
                    <th className="px-3 py-2 text-right">Advance</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {orders.map(o => (
                    <tr key={o.id}>
                      <td className="px-3 py-2 font-mono font-bold text-amber-900">{o.order_no}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{o.customer_name}</div>
                        <div className="text-[10px] text-stone-500">{o.customer_phone}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{o.item_description}</div>
                        <div className="text-[10px] text-stone-500">
                          {o.metal_type} · {Number(o.estimated_wt).toFixed(3)}g · {o.is_rate_locked ? `Locked @ ${formatINR(o.locked_rate)}` : 'Rate on Delivery'}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-bold">{formatINR(o.advance_amount)}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          o.status === 'ADJUSTED' ? 'bg-stone-200 text-stone-600' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {o.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right space-x-1">
                        <button
                          onClick={() => setPrintModal({ open: true, mode: 'ADVANCE', data: o })}
                          className="px-2 py-1 bg-stone-100 hover:bg-stone-200 rounded text-[11px] font-semibold cursor-pointer"
                        >
                          80mm Slip
                        </button>
                        {(o.status === 'PENDING' || o.status === 'READY') && (
                          <button
                            onClick={() => { handleSelectAdvance(o.order_no); setTab('POS'); }}
                            className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[11px] font-semibold cursor-pointer"
                          >
                            Adjust in Bill
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'HISTORY' && (
        <div className="space-y-4">
          {/* Open Estimate Slips */}
          {estimates.length > 0 && (
            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4">
              <h3 className="font-bold text-xs uppercase text-amber-950 mb-2">
                Open Estimate Slips ({estimates.length} unbilled)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {estimates.map(est => (
                  <div key={est.id} className="bg-white p-3 rounded-lg border border-amber-200 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-mono font-bold text-amber-900">{est.estimate_no}</div>
                      <div className="font-medium">{est.customer_name} · {formatINR(est.net_total)}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setPrintModal({ open: true, mode: 'ESTIMATE', data: est })}
                        className="px-2 py-1 bg-stone-100 rounded hover:bg-stone-200 font-semibold cursor-pointer"
                      >
                        Print
                      </button>
                      <button
                        onClick={() => loadEstimateIntoPos(est)}
                        className="px-2 py-1 bg-amber-600 text-white rounded hover:bg-amber-700 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3 h-3" /> Bill
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Estimate Bill History Search */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-sm text-stone-800">Estimate Bill History & Reprint</h3>
              <div className="relative">
                <Search className="w-4 h-4 text-stone-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  placeholder="Search Estimate No (EST-0001), Customer, Phone..."
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-lg w-72"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-stone-50 text-stone-500 border-b">
                  <tr>
                    <th className="px-3 py-2">Estimate Bill No</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2 text-right">Items</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2 text-right">Net Payable</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {bills.map(b => (
                    <tr key={b.id} className="hover:bg-stone-50">
                      <td className="px-3 py-2 font-mono font-bold text-amber-900">{b.bill_no}</td>
                      <td className="px-3 py-2 text-stone-600">{b.created_at}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{b.customer_name}</div>
                        <div className="text-[10px] text-stone-500">{b.customer_phone}</div>
                      </td>
                      <td className="px-3 py-2 text-right">{(b.items || []).length}</td>
                      <td className="px-3 py-2 text-right">{formatINR(b.total_amount)}</td>
                      <td className="px-3 py-2 text-right font-bold">{formatINR(b.net_payable)}</td>
                      <td className="px-3 py-2 text-right space-x-1.5">
                        <button
                          onClick={() => setPrintModal({ open: true, mode: 'ESTIMATE_BILL', data: b })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded font-semibold cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> Reprint 80mm
                        </button>
                        <button
                          onClick={() => {
                            const lines = (b.items || [])
                              .map(i => `• ${i.item_code} ${i.item_name} (${Number(i.net_wt).toFixed(3)}g, VA ${i.va_percent}%) = ${formatINR(i.line_total)}`)
                              .join('\n');
                            const txt =
                              `*${getShopName()} — ESTIMATE BILL*\n\n` +
                              `*Bill No: ${b.bill_no}*\n` +
                              `Date: ${b.created_at}\n` +
                              `Customer: ${b.customer_name}\n\n` +
                              `${lines}\n\n` +
                              `Subtotal: ${formatINR(b.subtotal)}\n` +
                              `${b.discount > 0 ? `Discount: -${formatINR(b.discount)}\n` : ''}` +
                              `${b.old_gold_amount > 0 ? `Old Gold Exchange Less: -${formatINR(b.old_gold_amount)}\n` : ''}` +
                              `${b.advance_adjusted > 0 ? `Advance Adjusted: -${formatINR(b.advance_adjusted)}\n` : ''}` +
                              `*Net Payable: ${formatINR(b.net_payable)}*\n` +
                              `Paid: ${formatINR(b.paid_total)}` +
                              `${b.credit_balance > 0 ? `\n*Credit Balance Due: ${formatINR(b.credit_balance)}*` : ''}`;
                            window.open(buildWhatsAppUrl(b.customer_phone, txt), '_blank');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded font-semibold cursor-pointer"
                        >
                          <MessageCircle className="w-3 h-3" /> WhatsApp
                        </button>
                      </td>
                    </tr>
                  ))}
                  {bills.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-stone-400">No Estimate Bills found yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {printModal.open && (
        <ReceiptPrintModal
          mode={printModal.mode}
          data={printModal.data}
          printerSettings={printerSettings}
          onClose={() => setPrintModal({ open: false, mode: 'ESTIMATE_BILL', data: null })}
        />
      )}
    </div>
  );
}
