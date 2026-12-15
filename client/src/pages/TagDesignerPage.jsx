import { useState, useEffect } from 'react';
import { Save, Printer, Sliders, Eye, Check } from 'lucide-react';
import { api } from '../lib/api';
import TagPreviewCard from '../components/TagPreviewCard';
import TagPrintModal from '../components/TagPrintModal';

const FIELD_TOGGLES = [
  { key: 'show_shop_name', label: 'AURUM JEWEL POS' },
  { key: 'show_barcode', label: 'Barcodes' },
  { key: 'show_item_code', label: 'Item Code' },
  { key: 'show_gross_wt', label: 'Gross Wt' },
  { key: 'show_net_wt', label: 'Net Wt' },
  { key: 'show_purity', label: 'Purity (916/18K)' },
  { key: 'show_va', label: 'VA %' },
  { key: 'show_huid', label: 'HUID' },
  { key: 'show_bis_logo', label: 'BIS Logo' }
];

export default function TagDesignerPage({ tagSettings, printerSettings, onSaved }) {
  const [draft, setDraft] = useState(tagSettings || {});
  const [zoom, setZoom] = useState(3);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [testPrint, setTestPrint] = useState(null);

  useEffect(() => {
    if (tagSettings) setDraft(tagSettings);
  }, [tagSettings]);

  const sampleItem = {
    item_code: 'RG-001',
    item_name: 'Casting Ladies Peacock Ring',
    metal_type: 'Gold 916',
    gross_wt: 4.35,
    stone_wt: 0.25,
    net_wt: 4.1,
    va_percent: 12,
    huid: 'A9K2M1',
    tray_location: 'TRAY-A1'
  };

  const nudge = (field, delta) => {
    setDraft(d => ({
      ...d,
      [field]: Number(((Number(d[field]) || 0) + delta).toFixed(2))
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.put('/api/settings/tag', draft);
      onSaved?.(res.tagSettings);
      setSavedMsg('TSC TE244 Tag Settings saved to SQLite database!');
      setTimeout(() => setSavedMsg(''), 3500);
    } finally {
      setSaving(false);
    }
  };

  const totalW = (Number(draft.tag_width_mm) || 50) + (Number(draft.tail_length_mm) ?? 30);
  const totalH = Number(draft.tag_height_mm) || 15;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Settings Panel */}
      <div className="lg:col-span-5 bg-white rounded-xl border border-stone-200 shadow-xs p-5 space-y-5">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-amber-700" />
            <h2 className="font-bold text-sm text-stone-900">TSC TE244 Tag Dimensions & Layout</h2>
          </div>
        </div>

        {/* Dimensions */}
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Tag Width (mm)</label>
            <input
              type="number"
              step="1"
              min="20"
              max="100"
              value={draft.tag_width_mm ?? 50}
              onChange={e => setDraft(d => ({ ...d, tag_width_mm: Number(e.target.value) }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Tag Height (mm)</label>
            <input
              type="number"
              step="1"
              min="10"
              max="50"
              value={draft.tag_height_mm ?? 15}
              onChange={e => setDraft(d => ({ ...d, tag_height_mm: Number(e.target.value) }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Tail Length (mm)</label>
            <input
              type="number"
              step="1"
              min="0"
              max="60"
              value={draft.tail_length_mm ?? 30}
              onChange={e => setDraft(d => ({ ...d, tail_length_mm: Number(e.target.value) }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </div>

        {/* Barcode Mode & Font Size */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Barcode Layout</label>
            <div className="grid grid-cols-2 bg-stone-100 rounded-lg p-1 text-xs">
              <button
                type="button"
                onClick={() => setDraft(d => ({ ...d, barcode_count: 1 }))}
                className={`py-1.5 rounded-md font-semibold ${Number(draft.barcode_count) === 1 ? 'bg-white shadow-xs text-amber-900' : 'text-stone-600'}`}
              >
                1 Barcode
              </button>
              <button
                type="button"
                onClick={() => setDraft(d => ({ ...d, barcode_count: 2 }))}
                className={`py-1.5 rounded-md font-semibold ${Number(draft.barcode_count) !== 1 ? 'bg-white shadow-xs text-amber-900' : 'text-stone-600'}`}
              >
                2 Barcodes (F & B)
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Font Size (pt)</label>
            <input
              type="number"
              step="0.5"
              min="4"
              max="14"
              value={draft.font_size_pt ?? 7}
              onChange={e => setDraft(d => ({ ...d, font_size_pt: Number(e.target.value) }))}
              className="w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </div>

        {/* X/Y Offset Nudge Controls */}
        <div className="grid grid-cols-2 gap-4 bg-stone-50 p-3 rounded-lg border border-stone-200">
          <div>
            <div className="text-xs font-bold text-amber-900 mb-2">Front Side Offset (mm)</div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span>X: {draft.front_offset_x ?? 0} mm</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => nudge('front_offset_x', -0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">-0.5</button>
                  <button type="button" onClick={() => nudge('front_offset_x', 0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">+0.5</button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>Y: {draft.front_offset_y ?? 0} mm</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => nudge('front_offset_y', -0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">-0.5</button>
                  <button type="button" onClick={() => nudge('front_offset_y', 0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">+0.5</button>
                </div>
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-bold text-sky-900 mb-2">Back Side Offset (mm)</div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span>X: {draft.back_offset_x ?? 0} mm</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => nudge('back_offset_x', -0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">-0.5</button>
                  <button type="button" onClick={() => nudge('back_offset_x', 0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">+0.5</button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>Y: {draft.back_offset_y ?? 0} mm</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => nudge('back_offset_y', -0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">-0.5</button>
                  <button type="button" onClick={() => nudge('back_offset_y', 0.5)} className="px-2 py-0.5 bg-white border rounded hover:bg-stone-100">+0.5</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Field Visibility Toggles */}
        <div>
          <div className="text-xs font-bold text-stone-700 mb-2">Show / Hide Fields</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {FIELD_TOGGLES.map(f => (
              <label key={f.key} className="flex items-center gap-2 text-xs bg-stone-50 px-2.5 py-2 rounded-lg border border-stone-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft[f.key])}
                  onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.checked ? 1 : 0 }))}
                  className="rounded text-amber-600 focus:ring-amber-500"
                />
                <span className="font-medium text-stone-700">{f.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex-1 py-2.5 px-4 bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm rounded-lg flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Tag Settings to DB'}
          </button>
          <button
            onClick={() => setTestPrint(sampleItem)}
            className="py-2.5 px-4 bg-stone-900 hover:bg-stone-800 text-white font-semibold text-sm rounded-lg flex items-center gap-2 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Test Print
          </button>
        </div>

        {savedMsg && (
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg">
            <Check className="w-4 h-4" />
            {savedMsg}
          </div>
        )}
      </div>

      {/* Live Zoomed Preview */}
      <div className="lg:col-span-7 bg-white rounded-xl border border-stone-200 shadow-xs p-5 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-amber-700" />
            <h2 className="font-bold text-sm text-stone-900">Zoomed Live Tag Preview (Front | Back | Tail)</h2>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-stone-500">Zoom:</span>
            {[2, 3, 4].map(z => (
              <button
                key={z}
                onClick={() => setZoom(z)}
                className={`px-2.5 py-1 rounded font-semibold ${zoom === z ? 'bg-amber-600 text-white' : 'bg-stone-100 text-stone-700'}`}
              >
                {z}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 bg-stone-100 rounded-xl border border-dashed border-stone-300 p-8 flex items-center justify-center overflow-auto min-h-[280px]">
          <div
            style={{
              width: `${totalW * zoom}mm`,
              height: `${totalH * zoom}mm`
            }}
            className="relative shadow-md bg-white"
          >
            <TagPreviewCard item={sampleItem} tagSettings={draft} zoom={zoom} showGuides={true} />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 text-xs text-stone-600 bg-amber-50/60 p-3 rounded-lg border border-amber-200">
          <div><strong className="text-amber-900">Amber Border:</strong> Front Side ({(Number(draft.tag_width_mm) || 50) / 2}mm)</div>
          <div><strong className="text-sky-900">Blue Border:</strong> Back Side ({(Number(draft.tag_width_mm) || 50) / 2}mm)</div>
          <div><strong className="text-stone-700">Total Ribbon:</strong> {totalW}mm × {totalH}mm</div>
        </div>
      </div>

      <TagPrintModal item={testPrint} tagSettings={draft} printerSettings={printerSettings} onClose={() => setTestPrint(null)} />
    </div>
  );
}
