// Shared rules for changing an existing stock item. Used by the edit form (PATCH /api/stock/:id)
// and by the Excel "update existing items" upload, so both behave exactly the same.
// The tag number is never editable. Sold and retired items are locked.

const {
  parseMetal, normalizeGoldPurity, goldPurityMessage, unknownMetalMessage, categoryMetalMessage, imitationPriceError
} = require('./metal');

// Statuses an edit may set. SOLD only comes from billing.
const EDIT_STATUSES = ['AVAILABLE', 'AT_KARIGAR', 'POLISH', 'DISPLAY'];

// field -> kind. Order is the order shown in history and previews.
const FIELDS = {
  item_name: 'name',
  category: 'category',
  metal_type: 'metal',
  purity: 'text',
  gross_wt: 'weight',
  stone_wt: 'weight',
  va_percent: 'percent',
  making_charge: 'money',
  fixed_price: 'optional_money',
  purchase_price: 'optional_money',
  huid: 'upper_text',
  tray_location: 'required_upper',
  status: 'status',
  quantity: 'quantity',
  lot_check: 'text'
};

const LABELS = {
  item_name: 'Name',
  category: 'Category',
  metal_type: 'Metal',
  purity: 'Purity',
  gross_wt: 'Gross wt',
  stone_wt: 'Stone wt',
  net_wt: 'Net wt',
  va_percent: 'VA %',
  making_charge: 'Making charge',
  fixed_price: 'Fixed price',
  purchase_price: 'Purchase price',
  huid: 'HUID',
  tray_location: 'Tray',
  status: 'Status',
  quantity: 'Quantity',
  lot_check: 'Lot check note'
};

class EditError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const isBlank = v => v === undefined || v === null || String(v).trim() === '';
const round = (n, dp) => Number(Number(n).toFixed(dp));

function parseNumber(field, v, { allowBlank = true, dp = 3 } = {}) {
  if (isBlank(v)) {
    if (allowBlank) return 0;
    throw new EditError(`${LABELS[field]} can't be blank`);
  }
  const n = Number(String(v).trim().replace(/,/g, ''));
  if (!Number.isFinite(n)) throw new EditError(`${LABELS[field]} "${v}" is not a number`);
  if (n < 0) throw new EditError(`${LABELS[field]} can't be negative`);
  return round(n, dp);
}

// Turns one incoming value into the stored form. `findCategory(name)` resolves a category name.
async function normalizeValue(field, v, findCategory) {
  switch (FIELDS[field]) {
    case 'name': {
      const s = String(v ?? '').trim();
      if (!s) throw new EditError('Name can\'t be blank');
      return s;
    }
    case 'category': {
      const cat = await findCategory(v);
      if (!cat) throw new EditError(`Unknown category "${String(v ?? '').trim()}"`);
      return cat.name;
    }
    case 'metal': {
      const m = parseMetal(v);
      if (!m) throw new EditError(isBlank(v) ? 'Metal can\'t be blank' : unknownMetalMessage(v));
      return m.metal;
    }
    case 'required_upper': {
      const s = String(v ?? '').trim().toUpperCase();
      if (!s) throw new EditError(`${LABELS[field]} can't be blank`);
      return s;
    }
    case 'text':
      return String(v ?? '').trim();
    case 'upper_text':
      return String(v ?? '').trim().toUpperCase();
    case 'weight':
      return parseNumber(field, v, { allowBlank: field !== 'gross_wt', dp: 3 });
    case 'percent':
      return parseNumber(field, v, { dp: 3 });
    case 'money':
      return parseNumber(field, v, { dp: 2 });
    case 'optional_money': {
      if (isBlank(v)) return null;
      const n = parseNumber(field, v, { dp: 2 });
      return n > 0 ? n : null;
    }
    case 'status': {
      const s = String(v ?? '').trim().toUpperCase();
      if (s === 'SOLD') throw new EditError('Status can\'t be set to SOLD here; items are sold through billing');
      if (!EDIT_STATUSES.includes(s)) throw new EditError(`Unknown status "${v}"`);
      return s;
    }
    case 'quantity': {
      const n = parseNumber(field, v, { allowBlank: false, dp: 0 });
      if (!Number.isInteger(n)) throw new EditError('Quantity must be a whole number');
      return n;
    }
    default:
      throw new EditError(`Field ${field} can't be edited`);
  }
}

// Compare stored and new values the way a person would (numbers as numbers, blank price = none).
function sameValue(field, a, b) {
  const kind = FIELDS[field] || 'weight';
  if (kind === 'optional_money') {
    const x = a === null || a === undefined || Number(a) === 0 ? null : Number(a);
    const y = b === null || b === undefined || Number(b) === 0 ? null : Number(b);
    return x === null || y === null ? x === y : round(x, 2) === round(y, 2);
  }
  if (['weight', 'percent', 'money', 'quantity'].includes(kind) || field === 'net_wt') {
    return round(Number(a) || 0, 3) === round(Number(b) || 0, 3);
  }
  return String(a ?? '') === String(b ?? '');
}

const show = v => (v === null || v === undefined ? '' : String(v));

// Works out the changes `patch` would make to `existing`. Only keys present in `patch` are looked at.
// Returns { values, changes } where values is the full set of new column values.
async function planEdit(existing, patch, findCategory) {
  if (existing.retired_at) throw new EditError(`${existing.item_code} is retired and can't be changed`, 409);
  if (existing.status === 'SOLD') throw new EditError(`${existing.item_code} is sold and can't be changed`, 409);

  const values = {};
  for (const field of Object.keys(FIELDS)) values[field] = existing[field];

  for (const field of Object.keys(FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    if (field === 'quantity' && existing.stock_type !== 'BULK') continue; // a tagged piece is always 1
    values[field] = await normalizeValue(field, patch[field], findCategory);
  }

  // An old-style metal name ("Gold 18K") still says the karat: keep it as purity when purity is blank.
  if (Object.prototype.hasOwnProperty.call(patch, 'metal_type') && !String(values.purity ?? '').trim()) {
    const karat = parseMetal(patch.metal_type)?.karat;
    if (karat) values.purity = karat;
  }
  // Metal and category must agree, checked when either is being changed (old rows are left alone otherwise).
  const touches = f => Object.prototype.hasOwnProperty.call(patch, f) && !sameValue(f, existing[f], values[f]);
  if (touches('metal_type') || touches('category')) {
    const cat = await findCategory(values.category);
    const catMetal = cat ? parseMetal(cat.metal_type)?.metal : null;
    const itemMetal = parseMetal(values.metal_type)?.metal;
    if (catMetal && itemMetal && catMetal !== itemMetal) throw new EditError(categoryMetalMessage(cat, catMetal));
  }

  if (values.metal_type === 'Gold') {
    const gold = normalizeGoldPurity(values.purity);
    if (!gold) throw new EditError(goldPurityMessage(values.purity));
    values.purity = gold;
  }
  const priceError = imitationPriceError(values.metal_type, values.fixed_price);
  if (priceError) throw new EditError(priceError);

  const gross = Number(values.gross_wt) || 0;
  const stone = Number(values.stone_wt) || 0;
  if (stone > gross) throw new EditError(`Stone wt (${stone}) can't be more than gross wt (${gross})`);
  if (gross <= 0 && values.fixed_price === null) {
    throw new EditError('Gross wt must be more than 0 (or give a fixed price)');
  }
  if (existing.stock_type === 'BULK' && values.quantity < 0) throw new EditError('Quantity can\'t be negative');
  values.net_wt = round(Math.max(0, gross - stone), 3);

  const changes = [];
  for (const field of [...Object.keys(FIELDS), 'net_wt']) {
    if (!sameValue(field, existing[field], values[field])) {
      changes.push({ field, label: LABELS[field], from: show(existing[field]), to: show(values[field]) });
    }
  }
  return { values, changes };
}

// Saves a planned edit and writes one history row per changed field. Runs inside transaction `t`.
async function applyEdit(t, existing, plan, user, source) {
  if (!plan.changes.length) return existing;
  const v = plan.values;
  const updated = await t.one(
    `UPDATE stock_items SET
       item_name = ?, category = ?, metal_type = ?, purity = ?, gross_wt = ?, stone_wt = ?, net_wt = ?,
       va_percent = ?, making_charge = ?, fixed_price = ?, purchase_price = ?, huid = ?, tray_location = ?, status = ?,
       quantity = ?, lot_check = ?
     WHERE id = ? RETURNING *`,
    [
      v.item_name, v.category, v.metal_type, v.purity, v.gross_wt, v.stone_wt, v.net_wt,
      v.va_percent, v.making_charge, v.fixed_price, v.purchase_price, v.huid, v.tray_location, v.status,
      v.quantity, v.lot_check, existing.id
    ]
  );
  for (const c of plan.changes) {
    await t.run(
      `INSERT INTO stock_item_history (stock_item_id, item_code, field, old_value, new_value, source, changed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [existing.id, existing.item_code, c.field, c.from, c.to, source, user]
    );
  }
  return updated;
}

module.exports = { FIELDS, LABELS, EDIT_STATUSES, EditError, planEdit, applyEdit };
