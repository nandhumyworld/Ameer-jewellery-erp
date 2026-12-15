import BarcodeSvg from './BarcodeSvg';
import { getShopName } from '../lib/shop';

function BisHallmarkIcon({ size = 10 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
      <polygon points="12,3 22,20 2,20" />
      <circle cx="12" cy="14" r="2.2" fill="currentColor" />
    </svg>
  );
}

export default function TagPreviewCard({ item, tagSettings, zoom = 1, showGuides = false }) {
  const t = tagSettings || {};
  const tagWidth = Number(t.tag_width_mm) || 50;
  const tagHeight = Number(t.tag_height_mm) || 15;
  const tailLen = Number(t.tail_length_mm) ?? 30;
  const sideWidth = tagWidth / 2;
  const fontSizePt = Number(t.font_size_pt) || 7;
  const barcodeCount = Number(t.barcode_count) === 1 ? 1 : 2;

  const sample = item || {
    item_code: 'RG-001',
    metal_type: 'Gold 916',
    gross_wt: 4.35,
    stone_wt: 0.25,
    net_wt: 4.1,
    va_percent: 12,
    huid: 'A9K2M1'
  };

  const purityLabel = sample.metal_type?.includes('916')
    ? '916'
    : sample.metal_type?.includes('18K')
      ? '18K'
      : sample.metal_type?.includes('24K')
        ? '24K'
        : '925';

  const frontStyle = {
    width: `${sideWidth}mm`,
    height: `${tagHeight}mm`,
    transform: `translate(${Number(t.front_offset_x) || 0}mm, ${Number(t.front_offset_y) || 0}mm)`,
    fontSize: `${fontSizePt}pt`,
    lineHeight: 1.15
  };

  const backStyle = {
    width: `${sideWidth}mm`,
    height: `${tagHeight}mm`,
    transform: `translate(${Number(t.back_offset_x) || 0}mm, ${Number(t.back_offset_y) || 0}mm)`,
    fontSize: `${fontSizePt}pt`,
    lineHeight: 1.15
  };

  return (
    <div
      style={{
        transform: `scale(${zoom})`,
        transformOrigin: 'top left',
        width: `${tagWidth + tailLen}mm`,
        height: `${tagHeight}mm`
      }}
      className="inline-flex items-center select-none text-black bg-white"
    >
      {/* Front Side */}
      <div
        style={frontStyle}
        className={`relative overflow-hidden px-1 py-0.5 flex flex-col justify-between bg-white ${
          showGuides ? 'border border-dashed border-amber-500' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-0.5 font-bold tracking-tight">
          {Boolean(t.show_shop_name) && (
            <span className="truncate uppercase" style={{ fontSize: `${Math.max(5, fontSizePt - 1)}pt` }}>
              {getShopName()}
            </span>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            {Boolean(t.show_bis_logo) && <BisHallmarkIcon size={9} />}
            {Boolean(t.show_purity) && <span className="font-extrabold">{purityLabel}</span>}
          </div>
        </div>

        {Boolean(t.show_barcode) && (
          <div className="my-auto flex justify-center overflow-hidden">
            <BarcodeSvg value={sample.item_code} height={Math.max(10, tagHeight * 1.1)} width={0.95} />
          </div>
        )}

        <div className="flex items-center justify-between font-bold">
          {Boolean(t.show_item_code) && <span>{sample.item_code}</span>}
          {Boolean(t.show_huid) && sample.huid && <span className="font-mono">H:{sample.huid}</span>}
        </div>
      </div>

      {/* Fold / Divider */}
      <div
        style={{ height: `${tagHeight}mm` }}
        className={showGuides ? 'border-l border-dotted border-stone-400' : 'border-l border-transparent'}
      />

      {/* Back Side */}
      <div
        style={backStyle}
        className={`relative overflow-hidden px-1 py-0.5 flex flex-col justify-between bg-white ${
          showGuides ? 'border border-dashed border-sky-500' : ''
        }`}
      >
        <div className="font-semibold space-y-0">
          {Boolean(t.show_gross_wt) && (
            <div className="flex justify-between">
              <span>G.Wt:</span>
              <span className="font-bold">{Number(sample.gross_wt).toFixed(3)}g</span>
            </div>
          )}
          {Boolean(t.show_net_wt) && (
            <div className="flex justify-between">
              <span>N.Wt:</span>
              <span className="font-bold">{Number(sample.net_wt).toFixed(3)}g</span>
            </div>
          )}
          {Boolean(t.show_va) && (
            <div className="flex justify-between">
              <span>VA%:</span>
              <span className="font-bold">{Number(sample.va_percent)}%</span>
            </div>
          )}
        </div>

        {Boolean(t.show_barcode) && barcodeCount === 2 ? (
          <div className="mt-auto flex justify-center overflow-hidden">
            <BarcodeSvg value={sample.item_code} height={Math.max(8, tagHeight * 0.8)} width={0.9} />
          </div>
        ) : (
          <div className="flex justify-between font-bold">
            {Boolean(t.show_item_code) && <span>{sample.item_code}</span>}
            {Boolean(t.show_purity) && <span>{purityLabel}</span>}
          </div>
        )}
      </div>

      {/* Rat Tail */}
      {tailLen > 0 && (
        <div
          style={{
            width: `${tailLen}mm`,
            height: `${Math.max(3, tagHeight * 0.28)}mm`
          }}
          className={`flex items-center justify-center text-[7px] text-stone-400 ${
            showGuides ? 'border border-dashed border-stone-300 bg-stone-50' : ''
          }`}
        >
          {showGuides ? `Tail ${tailLen}mm` : ''}
        </div>
      )}
    </div>
  );
}
