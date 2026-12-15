import { useState } from 'react';
import { Printer, MessageCircle, X, Wifi, Bluetooth, Usb } from 'lucide-react';
import { formatINR, buildWhatsAppUrl } from '../lib/format';
import { dispatchThermalPrint } from '../lib/printer';
import { getShopName } from '../lib/shop';

export default function ReceiptPrintModal({ mode = 'ESTIMATE_BILL', data, printerSettings = {}, onClose }) {
  const [printMsg, setPrintMsg] = useState({ type: '', text: '' });
  const [printing, setPrinting] = useState(false);

  if (!data) return null;

  const thermalMode = printerSettings.thermal_mode || 'USB';
  const paperWidth = printerSettings.thermal_paper_width || 80;
  const isAdvance = mode === 'ADVANCE';
  const docNo = data.bill_no || data.order_no || data.estimate_no;

  const handlePrint = async () => {
    setPrintMsg({ type: '', text: '' });
    setPrinting(true);
    try {
      const dispatchMode = isAdvance ? 'ADVANCE' : 'BILL';
      const res = await dispatchThermalPrint(dispatchMode, data, printerSettings);
      if (thermalMode === 'LAN') {
        setPrintMsg({ type: 'ok', text: res.message || `Printed via Wi-Fi LAN (${printerSettings.thermal_lan_ip})` });
      } else if (thermalMode === 'BLUETOOTH') {
        setPrintMsg({ type: 'ok', text: `Printed via Bluetooth (${res.deviceName})` });
      }
    } catch (err) {
      setPrintMsg({ type: 'err', text: err.message });
    } finally {
      setPrinting(false);
    }
  };

  const handleWhatsApp = () => {
    let text = '';
    if (isAdvance) {
      text = `*${getShopName()}*\n\n*Order / Advance Receipt: ${data.order_no}*\nCustomer: ${data.customer_name}\nItem: ${data.item_description}\nEst Wt: ${Number(data.estimated_wt).toFixed(3)}g\nAdvance Paid: *${formatINR(data.advance_amount)}* (${data.payment_mode})\n${data.is_rate_locked ? `Rate Locked @ ${formatINR(data.locked_rate)}/g` : 'Rate as on Delivery'}\nDelivery Date: ${data.delivery_date || 'TBA'}`;
    } else {
      const lines = (data.items || [])
        .map(i => `• ${i.item_code} ${i.item_name} (${Number(i.net_wt).toFixed(3)}g, VA ${i.va_percent}%) = ${formatINR(i.line_total)}`)
        .join('\n');
      text =
        `*${getShopName()} — ESTIMATE BILL*\n\n` +
        `*Bill No: ${data.bill_no}*\n` +
        `Date: ${data.created_at}\n` +
        `Customer: ${data.customer_name}\n\n` +
        `${lines}\n\n` +
        `Subtotal: ${formatINR(data.subtotal)}\n` +
        `${data.discount > 0 ? `Discount: -${formatINR(data.discount)}\n` : ''}` +
        `${data.old_gold_amount > 0 ? `Old Gold Exchange Less: -${formatINR(data.old_gold_amount)}\n` : ''}` +
        `${data.advance_adjusted > 0 ? `Advance Adjusted (${data.advance_order_no}): -${formatINR(data.advance_adjusted)}\n` : ''}` +
        `*Net Payable: ${formatINR(data.net_payable)}*\n` +
        `Paid: ${formatINR(data.paid_total)} (Cash: ${formatINR(data.pay_cash)}, UPI: ${formatINR(data.pay_upi)}, Card: ${formatINR(data.pay_card)})\n` +
        `${data.credit_balance > 0 ? `*Credit Balance Due: ${formatINR(data.credit_balance)}*\n` : ''}` +
        `\nThank you!`;
    }
    window.open(buildWhatsAppUrl(data.customer_phone, text), '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <style>{`
        @media print {
          @page {
            size: ${paperWidth}mm auto;
            margin: 3mm;
          }
        }
      `}</style>

      <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden my-auto">
        <div className="px-5 py-3 bg-stone-900 text-white flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-sm">
              {isAdvance ? `Advance Receipt (${docNo})` : `Estimate Bill (${docNo})`}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-800 text-[11px] text-amber-300 font-semibold">
              {thermalMode === 'LAN' && <Wifi className="w-3 h-3" />}
              {thermalMode === 'BLUETOOTH' && <Bluetooth className="w-3 h-3" />}
              {thermalMode === 'USB' && <Usb className="w-3 h-3" />}
              80mm Thermal ({thermalMode === 'LAN' ? `${printerSettings.thermal_lan_ip}:${printerSettings.thermal_lan_port}` : thermalMode})
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleWhatsApp}
              className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </button>
            <button
              onClick={handlePrint}
              disabled={printing}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {printing ? 'Printing...' : `Print 80mm (${thermalMode})`}
            </button>
            {thermalMode !== 'USB' && (
              <button
                onClick={() => window.print()}
                className="px-2.5 py-1.5 text-xs font-semibold bg-stone-700 hover:bg-stone-600 text-white rounded-lg cursor-pointer"
              >
                USB Dialog
              </button>
            )}
            <button onClick={onClose} className="p-1 text-stone-400 hover:text-white cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {printMsg.text && (
          <div
            className={`px-4 py-2 text-xs font-semibold no-print ${
              printMsg.type === 'err' ? 'bg-red-50 text-red-700 border-b border-red-200' : 'bg-emerald-50 text-emerald-800 border-b border-emerald-200'
            }`}
          >
            {printMsg.text}
          </div>
        )}

        <div className="p-5 bg-stone-100 flex justify-center max-h-[78vh] overflow-y-auto print:p-0 print:bg-white print:max-h-none print:overflow-visible">
          <div className="bg-white w-[76mm] p-3 text-black font-mono text-[11px] leading-snug shadow-sm border border-stone-200 print-only-container">
            <div className="text-center border-b border-dashed border-black pb-2 mb-2">
              <div className="font-bold text-sm tracking-wide">{getShopName()}</div>
            </div>

            <div className="text-center font-bold text-xs mb-1.5 uppercase">
              {isAdvance ? '*** ORDER / ADVANCE RECEIPT ***' : '*** ESTIMATE BILL ***'}
            </div>

            <div className="border-b border-dashed border-black pb-1.5 mb-2 text-[10px] space-y-0.5">
              <div className="flex justify-between">
                <span>No: <strong>{docNo}</strong></span>
                <span>{String(data.created_at || '').slice(0, 16)}</span>
              </div>
              <div>Cust: {data.customer_name} {data.customer_phone ? `(${data.customer_phone})` : ''}</div>
            </div>

            {isAdvance ? (
              <div className="space-y-1.5 text-[11px]">
                <div><strong>Metal:</strong> {data.metal_type}</div>
                <div><strong>Order:</strong> {data.item_description}</div>
                <div><strong>Est. Wt:</strong> {Number(data.estimated_wt).toFixed(3)} g</div>
                <div><strong>Delivery:</strong> {data.delivery_date || 'TBA'}</div>
                <div className="border-t border-dashed border-black pt-1.5 flex justify-between font-bold text-xs">
                  <span>ADVANCE PAID ({data.payment_mode}):</span>
                  <span>{formatINR(data.advance_amount)}</span>
                </div>
                <div className="text-center text-[10px] bg-stone-100 p-1 rounded border border-stone-300">
                  {data.is_rate_locked ? `RATE LOCKED @ ${formatINR(data.locked_rate)}/g` : 'RATE AS ON DELIVERY DATE'}
                </div>
              </div>
            ) : (
              <>
                <table className="w-full text-[10px] border-b border-dashed border-black mb-1.5">
                  <thead>
                    <tr className="border-b border-black text-left">
                      <th className="py-0.5">Item</th>
                      <th className="py-0.5 text-right">N.Wt</th>
                      <th className="py-0.5 text-right">Amt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.items || []).map((it, idx) => (
                      <tr key={idx} className="border-b border-dotted border-stone-300">
                        <td className="py-1 pr-1">
                          <div className="font-bold">{it.item_code} {it.item_name}</div>
                          <div className="text-[9px]">
                            G:{Number(it.gross_wt).toFixed(3)}g VA:{it.va_percent}% {it.making_charge > 0 ? `MC:${Number(it.making_charge).toFixed(0)}` : ''} {it.huid ? `H:${it.huid}` : ''}
                          </div>
                        </td>
                        <td className="py-1 text-right align-top">{Number(it.net_wt).toFixed(3)}</td>
                        <td className="py-1 text-right align-top font-bold">{Number(it.line_total).toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="space-y-0.5 text-[10px]">
                  <div className="flex justify-between"><span>Subtotal:</span><span>{formatINR(data.subtotal)}</span></div>
                  {data.discount > 0 && (
                    <div className="flex justify-between"><span>Discount:</span><span>-{formatINR(data.discount)}</span></div>
                  )}
                  <div className="flex justify-between font-bold border-t border-dashed border-black pt-1">
                    <span>Estimate Total:</span><span>{formatINR(data.total_amount)}</span>
                  </div>
                  {data.old_gold_amount > 0 && (
                    <div className="flex justify-between"><span>Less Old Gold:</span><span>-{formatINR(data.old_gold_amount)}</span></div>
                  )}
                  {data.advance_adjusted > 0 && (
                    <div className="flex justify-between"><span>Less Advance ({data.advance_order_no}):</span><span>-{formatINR(data.advance_adjusted)}</span></div>
                  )}
                  <div className="flex justify-between font-bold text-xs border-t border-black pt-1">
                    <span>NET PAYABLE:</span><span>{formatINR(data.net_payable)}</span>
                  </div>
                  <div className="pt-1 border-t border-dotted border-black text-[9px]">
                    Cash: {formatINR(data.pay_cash)} | UPI: {formatINR(data.pay_upi)} | Card: {formatINR(data.pay_card)}
                    {data.credit_balance > 0 && <div className="font-bold">Credit Bal: {formatINR(data.credit_balance)}</div>}
                  </div>
                </div>
              </>
            )}

            <div className="text-center border-t border-dashed border-black mt-2 pt-1.5 text-[9px]">
              Thank you!
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
