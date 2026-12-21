import { GOLD_PURITIES } from '../lib/format';

// Gold is billed by karat, so its purity is picked from the three the rate table knows.
// Silver and imitation keep a free-text purity (925, 75 ...).
export default function PurityInput({ metal, value, onChange, className = '' }) {
  if (String(metal || '').startsWith('Gold')) {
    const known = GOLD_PURITIES.includes(value);
    return (
      <select required value={known ? value : ''} onChange={e => onChange(e.target.value)} className={`${className} bg-white`}>
        <option value="" disabled>{value ? `"${value}" - choose` : 'Choose purity'}</option>
        {GOLD_PURITIES.map(p => <option key={p} value={p}>{p}</option>)}
      </select>
    );
  }
  return (
    <input
      type="text"
      placeholder="925 / 75"
      value={value}
      onChange={e => onChange(e.target.value)}
      className={className}
    />
  );
}
