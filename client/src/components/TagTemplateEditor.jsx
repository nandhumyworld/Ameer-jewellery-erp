import { useEffect, useRef, useState } from 'react';
import { Plus, Save, Trash2, Copy, X, Type, Barcode, Database, AlignLeft, AlignCenter, AlignRight, AlertTriangle, Star } from 'lucide-react';
import { api } from '../lib/api';
import TagCanvas, { PX_PER_MM } from './TagCanvas';
import { FIELDS, fieldInfo, METAL_OPTIONS, sampleFor, newTemplate, barcodeModuleMm } from '../lib/tagTemplate';

const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const inputCls = 'w-full px-2 py-1.5 border border-stone-300 rounded-md text-xs bg-white focus:ring-2 focus:ring-amber-500 outline-none';
const NUMERIC_FIELDS = ['gross_wt', 'net_wt', 'stone_wt', 'va_percent', 'making_charge', 'fixed_price', 'sale_rate_per_gram'];

function Num({ label, value, onChange, step = 0.1, min, max }) {
  return (
    <label className="block">
      <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">{label}</span>
      <input type="number" step={step} min={min} max={max} value={value ?? ''} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} className={inputCls} />
    </label>
  );
}

// Canvas tag designer. Every text, item field and barcode is a box: drag it, drag its corner to
// resize, or type exact X / Y / size (mm) on the right. Arrow keys nudge 0.1 mm (Shift: 1 mm).
// Used on the Tag Designer page and from the print window ("Edit" / "New template").
export default function TagTemplateEditor({ initialId = null, startNew = false, newMetal = 'ALL', onSaved, onClose }) {
  const [templates, setTemplates] = useState([]);
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState(-1);
  const [zoom, setZoom] = useState(3);
  const [sample, setSample] = useState(null);
  const [sampleCode, setSampleCode] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canvasRef = useRef(null);

  const open = (tpl) => {
    setDraft(tpl ? JSON.parse(JSON.stringify(tpl)) : null);
    setDirty(false);
    setSel(-1);
    setMsg(null);
    setConfirmDelete(false);
  };

  const load = async () => {
    try {
      const list = await api.get('/api/tag-templates');
      setTemplates(list);
      return list;
    } catch (err) {
      setMsg({ ok: false, text: err.message });
      return [];
    }
  };

  useEffect(() => {
    load().then(list => {
      if (startNew) open({ ...newTemplate(), metal_type: newMetal, name: '' });
      else open(list.find(t => t.id === initialId) || list[0] || newTemplate());
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!draft) return <div className="p-6 text-xs text-stone-500">Loading templates…</div>;

  const W = Number(draft.width_mm) || 80;
  const H = Number(draft.height_mm) || 11;
  const bodyW = W - (Number(draft.tail_mm) || 0);
  const item = sample || sampleFor(draft.metal_type === 'ALL' ? 'Gold' : draft.metal_type);
  const el = sel >= 0 ? draft.elements[sel] : null;

  const setT = (patch) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); };
  const setEl = (i, patch) => {
    setDraft(d => ({ ...d, elements: d.elements.map((e, k) => (k === i ? { ...e, ...patch } : e)) }));
    setDirty(true);
  };
  const addEl = (type) => {
    const base = { x: 1, y: 1, w: type === 'barcode' ? 18 : 12, h: type === 'barcode' ? 4 : 3 };
    const e = type === 'barcode' ? { type, field: 'item_code', ...base }
      : type === 'text' ? { type, text: 'TEXT', font_pt: 7, bold: true, align: 'left', ...base }
        : { type, field: 'gross_wt', prefix: 'G:', suffix: '', font_pt: 7, bold: true, align: 'left', ...base };
    setDraft(d => ({ ...d, elements: [...d.elements, e] }));
    setSel(draft.elements.length);
    setDirty(true);
  };
  const removeEl = (i) => {
    setDraft(d => ({ ...d, elements: d.elements.filter((_, k) => k !== i) }));
    setSel(-1);
    setDirty(true);
  };
  const duplicateEl = (i) => {
    const e = draft.elements[i];
    setDraft(d => ({ ...d, elements: [...d.elements, { ...e, x: clamp(r1(e.x + 1), 0, bodyW - e.w), y: clamp(r1(e.y + 1), 0, H - e.h) }] }));
    setSel(draft.elements.length);
    setDirty(true);
  };

  // Dragging: screen pixels -> mm at the current zoom, snapped to 0.1 mm, kept inside the tag.
  const onBoxPointerDown = (e, i, mode) => {
    e.preventDefault();
    e.stopPropagation();
    setSel(i);
    canvasRef.current?.focus();
    const start = { x: e.clientX, y: e.clientY, el: { ...draft.elements[i] } };
    const move = (ev) => {
      const dx = (ev.clientX - start.x) / (PX_PER_MM * zoom);
      const dy = (ev.clientY - start.y) / (PX_PER_MM * zoom);
      const s = start.el;
      if (mode === 'move') setEl(i, { x: r1(clamp(s.x + dx, 0, bodyW - s.w)), y: r1(clamp(s.y + dy, 0, H - s.h)) });
      else setEl(i, { w: r1(clamp(s.w + dx, 0.5, bodyW - s.x)), h: r1(clamp(s.h + dy, 0.5, H - s.y)) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onCanvasKey = (e) => {
    if (sel < 0) return;
    const step = e.shiftKey ? 1 : 0.1;
    const s = draft.elements[sel];
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      setEl(sel, { x: r1(clamp(s.x + dx, 0, bodyW - s.w)), y: r1(clamp(s.y + dy, 0, H - s.h)) });
    } else if (e.key === 'Delete') {
      e.preventDefault();
      removeEl(sel);
    } else if (e.key === 'Escape') {
      setSel(-1);
    }
  };

  const switchTo = (tpl) => {
    if (dirty) {
      setMsg({ ok: false, text: 'Save or discard your changes first.', discard: tpl });
      return;
    }
    open(tpl);
  };

  const save = async (asCopy = false) => {
    setSaving(true);
    setMsg(null);
    try {
      const body = { ...draft, name: asCopy ? `${draft.name} copy` : draft.name, is_default: asCopy ? false : draft.is_default };
      const saved = draft.id && !asCopy
        ? await api.put(`/api/tag-templates/${draft.id}`, body)
        : await api.post('/api/tag-templates', body);
      await load();
      open(saved);
      setMsg({ ok: true, text: `Template "${saved.name}" saved.` });
      onSaved?.(saved);
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!draft.id) return open(templates[0] || newTemplate());
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await api.del(`/api/tag-templates/${draft.id}`);
      const list = await load();
      open(list[0] || newTemplate());
      setMsg({ ok: true, text: 'Template deleted.' });
      onSaved?.(null);
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    }
  };

  const loadSample = async (e) => {
    e.preventDefault();
    const code = sampleCode.trim();
    if (!code) { setSample(null); return; }
    try {
      setSample(await api.get(`/api/stock/by-code/${encodeURIComponent(code)}`));
      setMsg(null);
    } catch {
      setMsg({ ok: false, text: `Tag "${code}" not found` });
    }
  };

  const moduleMm = el?.type === 'barcode' ? barcodeModuleMm(el.w, item.item_code) : null;
  const thinBarcodes = draft.elements.some(b => b.type === 'barcode' && barcodeModuleMm(b.w, item.item_code) < 0.25);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 text-xs">
      {/* Templates */}
      <div className="xl:col-span-2 bg-white rounded-xl border border-stone-200 p-3 space-y-2 self-start">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-stone-800">Templates</h3>
          <button
            type="button"
            onClick={() => switchTo({ ...newTemplate(), metal_type: draft.metal_type || 'ALL' })}
            className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-md flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" /> New
          </button>
        </div>
        {METAL_OPTIONS.map(m => {
          const list = templates.filter(t => t.metal_type === m.value);
          if (!list.length) return null;
          return (
            <div key={m.value}>
              <div className="text-[10px] font-bold uppercase text-stone-400 mt-1">{m.label}</div>
              {list.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => switchTo(t)}
                  className={`w-full text-left px-2 py-1.5 rounded-md flex items-center gap-1 cursor-pointer ${draft.id === t.id ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}
                >
                  {t.is_default && <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />}
                  <span className="truncate">{t.name}</span>
                </button>
              ))}
            </div>
          );
        })}
        {!draft.id && <div className="px-2 py-1.5 rounded-md bg-amber-100 text-amber-900 font-semibold">New template (not saved)</div>}
      </div>

      {/* Canvas */}
      <div className="xl:col-span-6 space-y-3">
        <div className="bg-white rounded-xl border border-stone-200 p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => addEl('field')} className="px-2.5 py-1.5 border border-stone-300 rounded-md font-semibold flex items-center gap-1 hover:bg-stone-50 cursor-pointer"><Database className="w-3.5 h-3.5" /> + Item field</button>
            <button type="button" onClick={() => addEl('text')} className="px-2.5 py-1.5 border border-stone-300 rounded-md font-semibold flex items-center gap-1 hover:bg-stone-50 cursor-pointer"><Type className="w-3.5 h-3.5" /> + Text</button>
            <button type="button" onClick={() => addEl('barcode')} className="px-2.5 py-1.5 border border-stone-300 rounded-md font-semibold flex items-center gap-1 hover:bg-stone-50 cursor-pointer"><Barcode className="w-3.5 h-3.5" /> + Barcode</button>
            <div className="ml-auto flex items-center gap-1">
              <span className="text-stone-500">Zoom</span>
              {[2, 3, 4, 5].map(z => (
                <button key={z} type="button" onClick={() => setZoom(z)} className={`px-2 py-1 rounded-md font-bold cursor-pointer ${zoom === z ? 'bg-amber-600 text-white' : 'bg-stone-100'}`}>{z}x</button>
              ))}
            </div>
          </div>

          <div
            ref={canvasRef}
            tabIndex={0}
            onKeyDown={onCanvasKey}
            className="bg-stone-200/70 rounded-lg p-6 overflow-auto outline-none focus:ring-2 focus:ring-sky-300"
            onPointerDown={() => setSel(-1)}
          >
            <div className="inline-block shadow-md">
              <TagCanvas template={draft} item={item} zoom={zoom} guides selected={sel} onBoxPointerDown={onBoxPointerDown} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-stone-500">
            <span>Label {W} × {H} mm (tail {Number(draft.tail_mm) || 0} mm, printable {bodyW} mm; dotted line = fold)</span>
            <span>Drag a box to move it, drag its blue corner to resize. Arrow keys: 0.1 mm, Shift + arrow: 1 mm, Delete removes.</span>
          </div>
          {thinBarcodes && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              A barcode is narrow for this tag number and may not scan. Make it wider, then test-scan a printed tag.
            </div>
          )}
          <form onSubmit={loadSample} className="flex flex-wrap items-center gap-2">
            <span className="text-stone-500">Preview with a real tag:</span>
            <input value={sampleCode} onChange={e => setSampleCode(e.target.value.toUpperCase())} placeholder="e.g. R9083" className="px-2 py-1 border border-stone-300 rounded-md font-mono w-28" />
            <button type="submit" className="px-2.5 py-1 bg-stone-900 text-white rounded-md font-semibold cursor-pointer">Show</button>
            {sample && <span className="text-stone-600">Showing <strong>{sample.item_code}</strong> · {sample.item_name}</span>}
            {sample && <button type="button" onClick={() => { setSample(null); setSampleCode(''); }} className="text-stone-500 underline cursor-pointer">sample item</button>}
          </form>
        </div>

        {msg && (
          <div className={`px-3 py-2 rounded-lg font-semibold flex items-center gap-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'}`}>
            <span>{msg.text}</span>
            {msg.discard && (
              <button type="button" onClick={() => open(msg.discard)} className="ml-auto px-2 py-0.5 bg-white border border-red-300 rounded-md cursor-pointer">Discard changes</button>
            )}
          </div>
        )}
      </div>

      {/* Properties */}
      <div className="xl:col-span-4 space-y-3">
        {el && (
          <div className="bg-white rounded-xl border-2 border-sky-300 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sky-900">
                {el.type === 'barcode' ? 'Barcode (tag number)' : el.type === 'text' ? 'Text box' : `Field: ${fieldInfo(el.field).label}`}
              </h3>
              <div className="flex gap-1">
                <button type="button" title="Duplicate" onClick={() => duplicateEl(sel)} className="p-1.5 rounded-md hover:bg-stone-100 cursor-pointer"><Copy className="w-3.5 h-3.5" /></button>
                <button type="button" title="Remove" onClick={() => removeEl(sel)} className="p-1.5 rounded-md hover:bg-red-50 text-red-600 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>

            {el.type === 'text' && (
              <label className="block">
                <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">Text</span>
                <input value={el.text} maxLength={60} onChange={e => setEl(sel, { text: e.target.value })} className={inputCls} />
              </label>
            )}
            {el.type === 'field' && (
              <>
                <label className="block">
                  <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">Shows</span>
                  <select value={el.field} onChange={e => setEl(sel, { field: e.target.value, decimals: undefined })} className={inputCls}>
                    {FIELDS.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">Before</span>
                    <input value={el.prefix || ''} maxLength={20} placeholder="G:" onChange={e => setEl(sel, { prefix: e.target.value })} className={inputCls} />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">After</span>
                    <input value={el.suffix || ''} maxLength={20} placeholder="g" onChange={e => setEl(sel, { suffix: e.target.value })} className={inputCls} />
                  </label>
                  {NUMERIC_FIELDS.includes(el.field) && (
                    <Num label="Decimals" step={1} min={0} max={3} value={el.decimals ?? ''} onChange={v => setEl(sel, { decimals: v === '' ? undefined : v })} />
                  )}
                </div>
              </>
            )}

            <div className="grid grid-cols-4 gap-2">
              <Num label="X (mm)" value={el.x} onChange={v => setEl(sel, { x: v })} />
              <Num label="Y (mm)" value={el.y} onChange={v => setEl(sel, { y: v })} />
              <Num label="Width (mm)" value={el.w} onChange={v => setEl(sel, { w: v })} />
              <Num label="Height (mm)" value={el.h} onChange={v => setEl(sel, { h: v })} />
            </div>

            {el.type !== 'barcode' ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-20"><Num label="Font (pt)" step={0.5} min={3} max={30} value={el.font_pt} onChange={v => setEl(sel, { font_pt: v })} /></div>
                <button type="button" onClick={() => setEl(sel, { bold: !el.bold })} className={`px-3 py-1.5 rounded-md font-black border cursor-pointer ${el.bold ? 'bg-stone-900 text-white border-stone-900' : 'border-stone-300'}`}>B</button>
                <button type="button" onClick={() => setEl(sel, { italic: !el.italic })} className={`px-3 py-1.5 rounded-md italic font-serif border cursor-pointer ${el.italic ? 'bg-stone-900 text-white border-stone-900' : 'border-stone-300'}`}>I</button>
                <div className="flex border border-stone-300 rounded-md overflow-hidden">
                  {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]].map(([a, Icon]) => (
                    <button key={a} type="button" onClick={() => setEl(sel, { align: a })} className={`px-2 py-1.5 cursor-pointer ${el.align === a ? 'bg-stone-900 text-white' : 'bg-white'}`}><Icon className="w-3.5 h-3.5" /></button>
                  ))}
                </div>
              </div>
            ) : (
              <div className={moduleMm < 0.25 ? 'text-amber-800 font-semibold' : 'text-stone-500'}>
                Thinnest bar ≈ {moduleMm.toFixed(2)} mm for {item.item_code}{moduleMm < 0.25 ? ' — may not scan; make it wider.' : ' (ok for a 203 dpi printer).'}
              </div>
            )}
          </div>
        )}

        <div className="bg-white rounded-xl border border-stone-200 p-3 space-y-2.5">
          <h3 className="font-bold text-stone-800">Template</h3>
          <div className="grid grid-cols-2 gap-2">
            <label className="block col-span-2">
              <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">Name *</span>
              <input value={draft.name} maxLength={60} placeholder="e.g. Gold Ring Tag" onChange={e => setT({ name: e.target.value })} className={inputCls} />
            </label>
            <label className="block">
              <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">For metal</span>
              <select value={draft.metal_type} onChange={e => setT({ metal_type: e.target.value })} className={inputCls}>
                {METAL_OPTIONS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 mt-4 font-semibold">
              <input type="checkbox" checked={Boolean(draft.is_default)} onChange={e => setT({ is_default: e.target.checked })} />
              Default for this metal
            </label>
            <Num label="Total width incl. tail (mm)" value={draft.width_mm} onChange={v => setT({ width_mm: v })} step={0.5} />
            <Num label="Height (mm)" value={draft.height_mm} onChange={v => setT({ height_mm: v })} step={0.5} />
            <Num label="Tail length (mm)" value={draft.tail_mm} onChange={v => setT({ tail_mm: v })} step={0.5} />
            <label className="block">
              <span className="block text-[10px] font-semibold text-stone-500 mb-0.5">Tail side</span>
              <select value={draft.tail_side} onChange={e => setT({ tail_side: e.target.value })} className={inputCls}>
                <option value="RIGHT">Right</option>
                <option value="LEFT">Left</option>
              </select>
            </label>
            <Num label="Print shift X (mm)" value={draft.offset_x_mm} onChange={v => setT({ offset_x_mm: v })} />
            <Num label="Print shift Y (mm)" value={draft.offset_y_mm} onChange={v => setT({ offset_y_mm: v })} />
          </div>
          <p className="text-[10px] text-stone-500">Print shift moves the whole print if the printer prints off-centre. It is not shown on this canvas.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={saving} onClick={() => save(false)} className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg flex items-center gap-1.5 cursor-pointer">
            <Save className="w-4 h-4" /> {saving ? 'Saving…' : draft.id ? 'Save template' : 'Create template'}
          </button>
          {draft.id && (
            <button type="button" disabled={saving} onClick={() => save(true)} className="px-3 py-2 border border-stone-300 rounded-lg font-semibold flex items-center gap-1.5 hover:bg-stone-50 cursor-pointer">
              <Copy className="w-4 h-4" /> Save as copy
            </button>
          )}
          <button type="button" onClick={remove} className="px-3 py-2 border border-red-200 text-red-700 rounded-lg font-semibold flex items-center gap-1.5 hover:bg-red-50 cursor-pointer">
            <Trash2 className="w-4 h-4" /> {!draft.id ? 'Discard' : confirmDelete ? `Click again to delete "${draft.name}"` : 'Delete'}
          </button>
          {onClose && (
            <button type="button" onClick={onClose} className="ml-auto px-3 py-2 border border-stone-300 rounded-lg font-semibold flex items-center gap-1.5 hover:bg-stone-50 cursor-pointer">
              <X className="w-4 h-4" /> {dirty ? 'Close without saving' : 'Close'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
