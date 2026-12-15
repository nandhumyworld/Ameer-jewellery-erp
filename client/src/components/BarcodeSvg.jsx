import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

export default function BarcodeSvg({ value, height = 18, width = 1.1, className = '' }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      JsBarcode(svgRef.current, String(value), {
        format: 'CODE128',
        width,
        height,
        displayValue: false,
        margin: 0,
        background: 'transparent',
        lineColor: '#000000'
      });
    } catch {
      // Fallback if unsupported char
    }
  }, [value, height, width]);

  return <svg ref={svgRef} className={className} style={{ maxWidth: '100%', display: 'block' }} />;
}
