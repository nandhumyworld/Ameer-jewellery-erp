import { Printer, X } from 'lucide-react';
import TagPreviewCard from './TagPreviewCard';

export default function TagPrintModal({ item, tagSettings, printerSettings = {}, onClose }) {
  if (!item) return null;

  const t = tagSettings || {};
  const totalW = (Number(t.tag_width_mm) || 50) + (Number(t.tail_length_mm) ?? 30);
  const totalH = Number(t.tag_height_mm) || 15;
  const barcodePrinter = printerSettings.barcode_printer_name || 'TSC TE244';

  const handlePrint = () => {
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
              {item.item_code} — {item.item_name} ({Number(item.net_wt).toFixed(3)} g)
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
            <TagPreviewCard item={item} tagSettings={tagSettings} zoom={2.2} showGuides={true} />
          </div>

          <div className="w-full grid grid-cols-3 gap-2 text-xs bg-white p-3 rounded-lg border border-stone-200">
            <div><span className="text-stone-400">Gross:</span> <strong>{Number(item.gross_wt).toFixed(3)}g</strong></div>
            <div><span className="text-stone-400">Net:</span> <strong>{Number(item.net_wt).toFixed(3)}g</strong></div>
            <div><span className="text-stone-400">Tray:</span> <strong>{item.tray_location}</strong></div>
            <div><span className="text-stone-400">VA%:</span> <strong>{item.va_percent}%</strong></div>
            <div><span className="text-stone-400">HUID:</span> <strong>{item.huid || '—'}</strong></div>
            <div><span className="text-stone-400">Purity:</span> <strong>{item.metal_type}</strong></div>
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
            Print Label ({barcodePrinter})
          </button>
        </div>
      </div>

      {/* Actual 1:1 Print Target */}
      <div className="hidden print:block print-only-container">
        <TagPreviewCard item={item} tagSettings={tagSettings} zoom={1} showGuides={false} />
      </div>
    </div>
  );
}
