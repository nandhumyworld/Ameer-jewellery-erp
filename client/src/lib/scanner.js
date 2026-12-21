import { useEffect, useRef } from 'react';

// Barcode scanners type a whole tag in a few milliseconds. Most also press Enter at the end, which
// submits the form as usual. For scanners set up WITHOUT the Enter suffix, this hook spots a fast
// burst of keys and submits by itself once the burst stops, so nobody has to press "Verify".
// A plain "pause" timer is NOT used on purpose: a person typing "P50" slowly would be submitted
// after "P5", and P5 is a real tag (P005).
//
// Usage: const onKeyDown = useScanAutoSubmit(() => handleScan());  <input onKeyDown={onKeyDown} ... />
export function useScanAutoSubmit(onScan, { minChars = 4, maxGapMs = 35, idleMs = 120 } = {}) {
  const cb = useRef(onScan);
  const state = useRef({ last: 0, burst: 0, timer: null });
  useEffect(() => { cb.current = onScan; });
  useEffect(() => () => clearTimeout(state.current.timer), []);

  return (e) => {
    const st = state.current;
    clearTimeout(st.timer);
    if (e.key === 'Enter') { st.burst = 0; return; } // the form submits; don't submit twice
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    const now = performance.now();
    st.burst = now - st.last <= maxGapMs ? st.burst + 1 : 1;
    st.last = now;
    if (st.burst >= minChars) {
      st.timer = setTimeout(() => { st.burst = 0; cb.current(); }, idleMs);
    }
  };
}
