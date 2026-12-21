import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { fieldText } from '../lib/tagTemplate';

export const PX_PER_MM = 96 / 25.4;

// A barcode stretched to exactly fill its box (mm), so the print matches the designer.
function BarcodeBox({ value }) {
  const ref = useRef(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    try {
      JsBarcode(svg, String(value || ' '), { format: 'CODE128', width: 2, height: 100, displayValue: false, margin: 0, background: 'transparent', lineColor: '#000' });
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.setAttribute('preserveAspectRatio', 'none');
    } catch {
      // a character CODE128 can't encode: leave the box empty
    }
  }, [value]);
  return <svg ref={ref} style={{ display: 'block', width: '100%', height: '100%', shapeRendering: 'crispEdges' }} />;
}

// Draws one tag from a template, in real millimetres. zoom only scales it on screen.
// guides: show the tail, the fold line and box outlines (designer / preview); off for the print copy.
// applyOffset: shift by the template's printer calibration (print copy only).
// onBoxPointerDown(e, index, mode) makes boxes draggable (mode 'move' or 'resize').
export default function TagCanvas({ template, item, zoom = 1, guides = false, applyOffset = false, selected = -1, onBoxPointerDown, onBackgroundPointerDown }) {
  if (!template) return null;
  const W = Number(template.width_mm) || 80;
  const H = Number(template.height_mm) || 11;
  const tail = Math.min(Number(template.tail_mm) || 0, W - 5);
  const bodyW = W - tail;
  const left = template.tail_side === 'LEFT';
  const ox = applyOffset ? Number(template.offset_x_mm) || 0 : 0;
  const oy = applyOffset ? Number(template.offset_y_mm) || 0 : 0;
  const editable = Boolean(onBoxPointerDown);

  return (
    <div style={{ width: `${W * zoom}mm`, height: `${H * zoom}mm` }}>
      <div
        className="tag-canvas"
        style={{ width: `${W}mm`, height: `${H}mm`, transform: zoom === 1 ? undefined : `scale(${zoom})`, transformOrigin: 'top left', position: 'relative', overflow: 'hidden', background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif' }}
      >
        {guides && tail > 0 && (
          <div
            style={{ position: 'absolute', top: 0, height: `${H}mm`, width: `${tail}mm`, left: left ? 0 : `${bodyW}mm`, fontSize: '5pt' }}
            className="bg-stone-100 border border-dashed border-stone-300 text-stone-400 flex items-center justify-center"
          >
            tail {tail} mm · not printed
          </div>
        )}
        <div
          onPointerDown={onBackgroundPointerDown}
          style={{ position: 'absolute', top: 0, left: `${left ? tail : 0}mm`, width: `${bodyW}mm`, height: `${H}mm`, transform: ox || oy ? `translate(${ox}mm, ${oy}mm)` : undefined }}
          className={guides ? 'outline outline-1 outline-amber-400' : ''}
        >
          {guides && <div style={{ position: 'absolute', left: `${bodyW / 2}mm`, top: 0, height: '100%', borderLeft: '0.2mm dotted #a8a29e' }} />}
          {(template.elements || []).map((el, i) => {
            const isSel = i === selected;
            const box = {
              position: 'absolute', left: `${el.x}mm`, top: `${el.y}mm`, width: `${el.w}mm`, height: `${el.h}mm`,
              cursor: editable ? 'move' : undefined, touchAction: editable ? 'none' : undefined
            };
            const outline = guides ? (isSel ? 'outline outline-1 outline-sky-600 bg-sky-50/40' : 'outline outline-1 outline-dashed outline-stone-300') : '';
            let inner = null;
            if (el.type === 'barcode') {
              inner = <BarcodeBox value={item?.item_code} />;
            } else {
              const txt = el.type === 'text' ? el.text : fieldText(el, item);
              inner = (
                <div
                  style={{
                    width: '100%', height: '100%', display: 'flex', alignItems: 'center',
                    justifyContent: el.align === 'right' ? 'flex-end' : el.align === 'center' ? 'center' : 'flex-start',
                    fontSize: `${el.font_pt || 6}pt`, fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? 'italic' : 'normal',
                    lineHeight: 1, whiteSpace: 'nowrap', overflow: 'hidden'
                  }}
                >
                  {txt}
                </div>
              );
            }
            return (
              <div key={i} style={box} className={outline} onPointerDown={editable ? e => onBoxPointerDown(e, i, 'move') : undefined}>
                {inner}
                {editable && isSel && (
                  <div
                    onPointerDown={e => { e.stopPropagation(); onBoxPointerDown(e, i, 'resize'); }}
                    style={{ position: 'absolute', right: '-0.6mm', bottom: '-0.6mm', width: '1.4mm', height: '1.4mm', cursor: 'nwse-resize' }}
                    className="bg-sky-600 rounded-[0.2mm]"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
