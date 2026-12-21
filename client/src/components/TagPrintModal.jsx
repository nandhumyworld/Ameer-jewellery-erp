import { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import TagPreviewCard from './TagPreviewCard';
import { api } from '../lib/api';

// Prints one tag, several copies of one tag (a bulk lot: one per piece), or a list of tags
// (several pieces added in one go). Each label is its own printed page.
export default function TagPrintModal({ item, items, tagSettings, printerSettings = {}, onClose }) {
  const list = items && items.length ? items : item ? [item] : [];
  const single = list.length === 1 ? list[0] : null;
  const defaultCopies = single && single.stock_type === 'BULK' ? Math.max(1, Number(single.quantity) || 1) : 1;
  const [copies, setCopies] = useState(defaultCopies);
  useEffect(() => setCopies(defaultCopies), [single?.id, defaultCopies]);

  if (!list.length) return null;
  const first = list[0];
  const labels = single
    ? Array.from({ length: Math.min(500, Math.max(1, parseInt(copies, 10) || 1)) }, () => single)
    : list;

  const t = tagSettings || {};
  const totalW = (Number(t.tag_width_mm) || 50) + (Number(t.tail_length_mm) ?? 30);
  const totalH = Number(t.tag_height_mm) || 15;
  const barcodePrinter = printerSettings.barcode_printer_name || 'TSC TE244';

  // Record that these tags were sent to the printer (time, who, copies), then print.
  // Test labels from the designer / printer settings have no id and are not logged.
  const handlePrint = async () => {
    const log = single
      ? (single.id ? [{ id: single.id, copies: labels.length }] : [])
      : list.filter(i => i.id).map(i => ({ id: i.id, copies: 1 }));
    if (log.length) {
      try {
        await api.post('/api/stock/print-log', { items: log });
      } catch {
        // printing must still work if the log can't be written (e.g. no Stock permission)
      }
    }
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      {/* Dynamic thermal @page sizing for Barcode Label Printer */}
      <style>{`
        @media print {
          @page {
            size: ${totalW}mm ${totalH}mm;
            margin: 0;
          }
        }
      `}</style>

      <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full overflow-hidden no-print">
        <div className="px-5 py-3.5 bg-amber-950 text-amber-50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm tracking-wide">BARCODE LABEL READY ({barcodePrinter})</h3>
            <p className="text-xs text-amber-200/80">
              {single
                ? `${first.item_code} — ${first.item_name} (${Number(first.net_wt).toFixed(3)} g)`
                : `${list.length} tags: ${list[0].item_code} … ${list[list.length - 1].item_code}`}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-amber-900 text-amber-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 bg-stone-100 flex flex-col items-center gap-4">
          <div className="text-xs text-stone-500 font-medium">
            2x Zoomed Tag Preview ({t.tag_width_mm || 50}mm × {t.tag_height_mm || 15}mm + {t.tail_length_mm ?? 30}mm tail)
          </div>

          <div
            className="bg-white p-4 rounded-lg shadow-sm border border-stone-200 overflow-auto max-w-full"
            style={{ minHeight: `${totalH * 2.2 + 32}mm` }}
          >
            <TagPreviewCard item={first} tagSettings={tagSettings} zoom={2.2} showGuides={true} />
          </div>

          {single ? (
            <label className="w-full flex items-center justify-between gap-2 text-xs bg-white p-3 rounded-lg border border-stone-200">
              <span className="font-semibold text-stone-700">
                Copies to print{single.stock_type === 'BULK' ? ` (lot of ${single.quantity} pieces)` : ''}
              </span>
              <input
                type="number"
                min="1"
                max="500"
                value={copies}
                onChange={e => setCopies(e.target.value)}
                className="w-20 px-2 py-1 text-right border border-stone-300 rounded font-bold"
              />
            </label>
          ) : (
            <div className="w-full max-h-28 overflow-y-auto text-xs bg-white p-3 rounded-lg border border-stone-200 font-mono">
              {list.map(i => (
                <div key={i.id || i.item_code}>{i.item_code} · {Number(i.net_wt).toFixed(3)} g</div>
              ))}
            </div>
          )}

          <div className="w-full grid grid-cols-3 gap-2 text-xs bg-white p-3 rounded-lg border border-stone-200">
            <div><span className="text-stone-400">Gross:</span> <strong>{Number(first.gross_wt).toFixed(3)}g</strong></div>
            <div><span className="text-stone-400">Net:</span> <strong>{Number(first.net_wt).toFixed(3)}g</strong></div>
            <div><span className="text-stone-400">Tray:</span> <strong>{first.tray_location}</strong></div>
            <div><span className="text-stone-400">VA%:</span> <strong>{first.va_percent}%</strong></div>
            <div><span className="text-stone-400">HUID:</span> <strong>{first.huid || '—'}</strong></div>
            <div><span className="text-stone-400">Purity:</span> <strong>{first.purity || first.metal_type}</strong></div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-white border-t border-stone-200 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 rounded-lg"
          >
            Close (Esc)
          </button>
          <button
            onClick={handlePrint}
            autoFocus
            className="px-5 py-2 text-sm font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print {labels.length > 1 ? `${labels.length} Labels` : 'Label'} ({barcodePrinter})
          </button>
        </div>
      </div>

      {/* Actual 1:1 Print Target */}
      <div className="hidden print:block print-only-container">
        {labels.map((lab, i) => (
          <div key={i} style={{ breakAfter: i < labels.length - 1 ? 'page' : 'auto' }}>
            <TagPreviewCard item={lab} tagSettings={tagSettings} zoom={1} showGuides={false} />
          </div>
        ))}
      </div>
    </div>
  );
}
