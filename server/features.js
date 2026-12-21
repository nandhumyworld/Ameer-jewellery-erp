// Every switchable feature of the app. Keys must match the frontend NAV_ITEMS and role_features rows.
// ADMIN always has every feature plus user management (not switchable).
const FEATURES = [
  { key: 'BILLING', label: 'Billing & POS' },
  { key: 'STOCK', label: 'Stock & Tag Print (add items, print tags)' },
  { key: 'STOCK_EDIT', label: 'Edit Existing Items (form & Excel update)' },
  { key: 'CATEGORY_ADD', label: 'Add Categories (Stock page +)' },
  { key: 'AUDIT', label: 'Staff Audit' },
  { key: 'TAG_DESIGNER', label: 'Tag Designer' },
  { key: 'PRINTERS', label: 'Printer Settings' },
  { key: 'CLOSING', label: 'Night Closing' },
  { key: 'LEDGERS', label: 'Karigar & Cash' },
  { key: 'EXCEL', label: 'Excel Import & Export' },
  { key: 'RETIRE', label: 'Retire Stock Items (with PIN)' },
  { key: 'RATES', label: 'Update Gold / Silver Rates' }
];

const FEATURE_KEYS = FEATURES.map(f => f.key);
const ROLES = ['ADMIN', 'OWNER', 'STAFF'];

module.exports = { FEATURES, FEATURE_KEYS, ROLES };
