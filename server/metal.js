// Metal type is one of three: Gold, Silver, Imitation. The gold karat (916 / 18K / 24K) lives in purity,
// and the bill rate is chosen from purity. Older spellings ("Gold 916", "gold 18k", "22K", "silver")
// are still accepted everywhere an item comes in, and turned into the new form.

const METALS = ['Gold', 'Silver', 'Imitation'];

// Karat written inside an old-style metal name -> purity value.
function karatFrom(text) {
  const s = String(text || '').toLowerCase();
  if (/24\s*k|\b999\b|\b995\b/.test(s)) return '24K';
  if (/18\s*k|\b750\b/.test(s)) return '18K';
  if (/22\s*k|\b916\b/.test(s)) return '916';
  return '';
}

// Returns { metal, karat } or null when the metal isn't one of the three.
// karat is the purity implied by an old-style name ("Gold 18K" -> "18K"), '' when none.
function parseMetal(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('gold') || /^(22|18|24)\s*k$/.test(s) || s === '916') return { metal: 'Gold', karat: karatFrom(s) };
  if (s.startsWith('silver')) return { metal: 'Silver', karat: '' };
  if (s.startsWith('imitation')) return { metal: 'Imitation', karat: '' };
  return null;
}

// Gold is billed by karat, so its purity must be one the rate table knows: 916, 18K or 24K.
// Common spellings are accepted and stored in that form. "75" is NOT read as 18K on purpose:
// on silver items it means something else, and a wrong karat changes the bill.
const GOLD_PURITIES = ['916', '18K', '24K'];
function normalizeGoldPurity(raw) {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '').replace(/(CT|KT|CARAT|KARAT)$/, 'K');
  if (['916', '91.6', '22K', '22'].includes(s)) return '916';
  if (['18K', '18', '750', '75.0'].includes(s)) return '18K';
  if (['24K', '24', '999', '99.9', '995', '99.5'].includes(s)) return '24K';
  return null;
}
const goldPurityMessage = raw =>
  `Gold purity must be 916, 18K or 24K${String(raw ?? '').trim() ? ` (got "${String(raw).trim()}")` : ''}`;

// Each category belongs to one metal; an item's metal must match its category.
const categoryMetalMessage = (category, catMetal) => `Category ${category.name} is for ${catMetal} items`;

const unknownMetalMessage = raw => `Unknown metal "${String(raw ?? '').trim()}". Use Gold, Silver or Imitation.`;

// Metal + purity for a new item. Purity typed by the user wins; otherwise the karat from an
// old-style metal name, then the category's default purity. Returns { error } when the metal is unknown.
function resolveMetal(rawMetal, rawPurity, category) {
  const parsed = parseMetal(rawMetal || (category && category.metal_type));
  if (!parsed) return { error: unknownMetalMessage(rawMetal || (category && category.metal_type)) };
  const typed = String(rawPurity ?? '').trim();
  const catMetal = category ? parseMetal(category.metal_type)?.metal : null;
  if (catMetal && catMetal !== parsed.metal) return { error: categoryMetalMessage(category, catMetal) };
  const fromCategory = catMetal ? String(category.default_purity || '') : '';
  const purity = typed || parsed.karat || fromCategory;
  if (parsed.metal !== 'Gold') return { metal: parsed.metal, purity };
  const gold = normalizeGoldPurity(purity);
  return gold ? { metal: 'Gold', purity: gold } : { error: goldPurityMessage(purity) };
}

// Imitation is never sold by weight, so it must carry a price.
function imitationPriceError(metal, fixedPrice) {
  return metal === 'Imitation' && !(Number(fixedPrice) > 0) ? 'Imitation items need a fixed sale price' : null;
}

module.exports = {
  METALS, GOLD_PURITIES, parseMetal, resolveMetal, karatFrom, normalizeGoldPurity, goldPurityMessage,
  unknownMetalMessage, categoryMetalMessage, imitationPriceError
};
