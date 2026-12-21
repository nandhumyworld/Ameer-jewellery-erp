import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Pencil, Plus } from 'lucide-react';
import TagCanvas, { PX_PER_MM } from './TagCanvas';
import TagTemplateEditor from './TagTemplateEditor';
import { api } from '../lib/api';
import { pickTemplate } from '../lib/tagTemplate';

// Prints one tag, several copies of one tag (a bulk lot: one per piece), or a list of tags.
// Choose a template (the item's metal default is picked first), check the preview, print.
// With the Tag Designer permission the template can be edited, or a new one made, right here.
// Each label is one printed page of exactly the template's size (total width incl. tail x height).
export default function TagPrintModal({ item, items, printerSettings = {}, onClose, canDesign = false }) {
  const list = items && items.length ? items : item ? [item] : [];
  const single = list.length === 1 ? list[0] : null;
  const defaultCopies = single && single.stock_type === 'BULK' ? Math.max(1, Number(single.quantity) || 1) : 1;
  const [copies, setCopies] = useState(defaultCopies);
  const [templates, setTemplates] = useState(null);
  const [templateId, setTemplateId] = useState(null);
  const [editor, setEditor] = useState(null); // { id } to edit, { isNew: true } to create
  const [loadError, setLoadError] = useState('');
  useEffect(() => setCopies(defaultCopies), [single?.id, defaultCopies]);

  const first = list[0];
  const loadTemplates = async (preferId) => {
    try {
      const t = await api.get('/api/tag-templates');
      setTemplates(t);
      setTemplateId(cur => {
        const want = preferId ?? cur;
        if (want && t.some(x => x.id === want)) return want;
        return pickTemplate(t, first?.metal_type)?.id ?? null;
      });
    } catch (err) {
      setLoadError(err.message);
      setTemplates([]);
    }
  };
  useEffect(() => {
    if (list.length) loadTemplates();
  }, [list.length, first?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list.length) return null;
  const tpl = (templates || []).find(t => t.id === templateId) || null;
  const labels = single
    ? Array.from({ length: Math.min(500, Math.max(1, parseInt(copies, 10) || 1)) }, () => single)
    : list;
  const W = Number(tpl?.width_mm) || 80;
  const H = Number(tpl?.height_mm) || 11;
  const previewZoom = Math.min(3, 440 / (W * PX_PER_MM));
  const barcodePrinter = printerSettings.barcode_printer_name || 'TSC TE244';
  const metals = [...new Set(list.map(i => (String(i.metal_type).startsWith('Gold') ? 'Gold' : i.metal_type)))];

  // Record that these tags were sent to the printer (time, who, copies, template), then print.
  // Test labels (no id) are not logged.
  const handlePrint = async () => {
    const log = single
      ? (single.id ? [{ id: single.id, copies: labels.length }] : [])
      : list.filter(i => i.id).map(i => ({ id: i.id, copies: 1 }));
    if (log.length) {
      try {
        await api.post('/api/stock/print-log', { items: log, template_name: tpl?.name || '' });
      } catch {
        // printing must still work if the log can't be written
      }
    }
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      {tpl && (
        <style>{`
          @page { size: ${W}mm ${H}mm; margin: 0; }
          @media print {
            html, body { width: ${W}mm; margin: 0 !important; padding: 0 !important; background: #fff !important; }
            body > *:not(.tag-print-root) { display: none !important; }
            .tag-print-root { display: block !important; }
          }
        `}</style>
      )}

      <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full overflow-hidden no-print">
        <div className="px-5 py-3.5 bg-amber-950 text-amber-50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm tracking-wide">PRINT TAGS ({barcodePrinter})</h3>
            <p className="text-xs text-amber-200/80">
              {single
                ? `${first.item_code} — ${first.item_name}`
                : `${list.length} tags: ${list[0].item_code} … ${list[list.length - 1].item_code}`}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-amber-900 text-amber-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 bg-stone-100 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-stone-700">Template</span>
            <select
              value={templateId ?? ''}
              onChange={e => setTemplateId(Number(e.target.value))}
              className="flex-1 min-w-40 px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-bold"
            >
              {templates === null && <option value="">Loading…</option>}
              {(templates || []).map(t => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.metal_type === 'ALL' ? 'any metal' : t.metal_type}{t.is_default ? ', default' : ''}) · {Number(t.width_mm)}×{Number(t.height_mm)} mm
                </option>
              ))}
            </select>
            {canDesign && tpl && (
              <button type="button" onClick={() => setEditor({ id: tpl.id })} className="px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg font-semibold flex items-center gap-1 hover:bg-stone-50 cursor-pointer">
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            {canDesign && (
              <button type="button" onClick={() => setEditor({ isNew: true })} className="px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg font-semibold flex items-center gap-1 hover:bg-stone-50 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            )}
          </div>
          {loadError && <div className="text-xs text-red-700 font-semibold">{loadError}</div>}
          {tpl && metals.length === 1 && tpl.metal_type !== 'ALL' && tpl.metal_type !== metals[0] && (
            <div className="text-xs text-amber-800 font-semibold">This template is made for {tpl.metal_type}; the tag is {metals[0]}.</div>
          )}

          <div className="bg-white p-4 rounded-lg border border-stone-200 flex justify-center overflow-auto">
            {tpl ? <TagCanvas template={tpl} item={first} zoom={previewZoom} guides /> : <span className="text-xs text-stone-500">No template</span>}
          </div>
          {tpl && (
            <div className="text-[11px] text-stone-500 text-center">
              Prints {W} × {H} mm per label (tail {Number(tpl.tail_mm)} mm included). Set the printer's paper size to the same.
            </div>
          )}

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
                <div key={i.id || i.item_code}>{i.item_code} · {i.item_name}</div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-white border-t border-stone-200 flex items-center justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 rounded-lg">
            Close (Esc)
          </button>
          <button
            onClick={handlePrint}
            disabled={!tpl}
            autoFocus
            className="px-5 py-2 text-sm font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-lg flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print {labels.length > 1 ? `${labels.length} Labels` : 'Label'}
          </button>
        </div>
      </div>

      {editor && (
        <div className="fixed inset-0 z-[60] bg-stone-100 overflow-y-auto p-4 no-print">
          <div className="max-w-[1500px] mx-auto space-y-3">
            <h2 className="font-bold text-stone-900">Tag templates</h2>
            <TagTemplateEditor
              initialId={editor.id ?? null}
              startNew={Boolean(editor.isNew)}
              newMetal={metals.length === 1 ? metals[0] : 'ALL'}
              onSaved={saved => loadTemplates(saved?.id)}
              onClose={() => { setEditor(null); loadTemplates(); }}
            />
          </div>
        </div>
      )}

      {/* Actual 1:1 print target, placed directly in <body> so nothing else prints and each label
          starts at the page's top-left corner. */}
      {tpl && createPortal(
        <div className="tag-print-root" style={{ display: 'none' }}>
          {labels.map((lab, i) => (
            <div key={i} style={{ width: `${W}mm`, height: `${H}mm`, overflow: 'hidden', breakAfter: i < labels.length - 1 ? 'page' : 'auto' }}>
              <TagCanvas template={tpl} item={lab} applyOffset />
            </div>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
