// End-to-end API tests against a real PostgreSQL test database.
// Run:  npm run db:up   then   npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let srv;
let admin;
const PIN = { 'x-admin-pin': '4321' };

before(async () => {
  srv = await startTestServer();
  admin = srv.client();
  const r = await admin.login('admin', 'Admin#12345');
  assert.equal(r.status, 200);
});

after(async () => {
  await srv.close();
});

const item = (over = {}) => ({ item_name: 'Test Ring', category: 'Ring', metal_type: 'Gold 916', gross_wt: 5, stone_wt: 0.5, va_percent: 12, ...over });

// ---------------------------------------------------------------- auth
test('auth: API is closed without login, bad password rejected, first admin must change password', async () => {
  const anon = srv.client();
  assert.equal((await anon.get('/api/stock')).status, 401);
  assert.equal((await anon.get('/api/health')).status, 200);
  assert.equal((await anon.login('admin', 'wrong-pass')).status, 401);

  const me = await admin.get('/api/auth/me');
  assert.equal(me.data.user.role, 'ADMIN');
  assert.equal(me.data.user.must_change_password, true);

  const ch = await admin.post('/api/auth/change-password', { current_password: 'Admin#12345', new_password: 'Admin#67890' });
  assert.equal(ch.status, 200);
  assert.equal((await admin.get('/api/auth/me')).data.user.must_change_password, false);
});

// ---------------------------------------------------------------- tag numbers
test('tags: generated codes continue per prefix and are never handed out twice', async () => {
  const a = await admin.post('/api/stock', item()); // no item_code -> allocated
  assert.equal(a.status, 201);
  assert.equal(a.data.item.item_code, 'RG-001');
  assert.equal(a.data.nextCode, 'RG-002');

  const preview = await admin.get('/api/stock/next-code?category=Ring');
  assert.equal(preview.data.nextCode, 'RG-002');

  const b = await admin.post('/api/stock', item({ item_code: 'rg-002 ' })); // typed, lower-case + space
  assert.equal(b.status, 201);
  assert.equal(b.data.item.item_code, 'RG-002');
  assert.equal(b.data.nextCode, 'RG-003');
});

test('tags: duplicates are rejected, including different zero-padding', async () => {
  const dup = await admin.post('/api/stock', item({ item_code: 'RG-002' }));
  assert.equal(dup.status, 409);
  const padded = await admin.post('/api/stock', item({ item_code: 'RG-0002' }));
  assert.equal(padded.status, 409);
  assert.match(padded.data.error, /RG-002/);
});

test('tags: database itself blocks deleting a stock row or changing its tag', async () => {
  await assert.rejects(srv.db.run(`DELETE FROM stock_items WHERE item_code = 'RG-001'`), /cannot be deleted/);
  await assert.rejects(srv.db.run(`UPDATE stock_items SET item_code = 'RG-999' WHERE item_code = 'RG-001'`), /cannot be changed/);
});

// ---------------------------------------------------------------- retire / restore
test('retire: needs PIN + reason, hides the item everywhere, tag can never be reused', async () => {
  const rg1 = (await admin.get('/api/stock/by-code/RG-001')).data;

  assert.equal((await admin.post('/api/admin/retire', { ids: [rg1.id], reason: 'damaged' }, { 'x-admin-pin': '0000' })).status, 403);
  assert.equal((await admin.post('/api/admin/retire', { ids: [rg1.id], reason: '' }, PIN)).status, 400);

  const r = await admin.post('/api/admin/retire', { ids: [rg1.id], reason: 'damaged piece' }, PIN);
  assert.equal(r.status, 200);
  assert.equal(r.data.retiredCount, 1);

  // hidden from stock list, filters summary, billing scan
  const list = await admin.get('/api/stock?status=ALL&limit=500');
  assert.ok(!list.data.items.some(i => i.item_code === 'RG-001'));
  assert.equal((await admin.get('/api/stock/by-code/RG-001')).status, 410);
  const filters = await admin.get('/api/stock/filters');
  assert.equal(filters.data.summary.total_items, 1);

  // tag can never be reused - manually, by padding, or by import
  const again = await admin.post('/api/stock', item({ item_code: 'RG-001' }));
  assert.equal(again.status, 409);
  assert.match(again.data.error, /retired/);
  assert.equal((await admin.post('/api/stock', item({ item_code: 'RG-1' }))).status, 409);
  const imp = await admin.post('/api/excel/import', { rows: [{ item_code: 'RG-001', item_name: 'x', gross_wt: 2 }] });
  assert.equal(imp.data.inserted, 0);
  assert.match(imp.data.skipped[0].reason, /retired/);

  // the generator still moves forward, never back to RG-001
  assert.equal((await admin.get('/api/stock/next-code?category=Ring')).data.nextCode, 'RG-003');

  // the row still exists in the database, with history
  const row = await srv.db.one(`SELECT retired_at, retired_reason FROM stock_items WHERE item_code = 'RG-001'`);
  assert.ok(row.retired_at);
  assert.equal(row.retired_reason, 'damaged piece');
  const log = await admin.get(`/api/admin/retire-log?item_id=${rg1.id}`, PIN);
  assert.equal(log.data[0].action, 'RETIRE');

  // old hard delete endpoint is gone
  assert.equal((await admin.post('/api/admin/permanent-delete', { ids: [rg1.id] }, PIN)).status, 410);
});

test('restore: only ADMIN with PIN can restore; item comes back with the same tag', async () => {
  // owner with RETIRE feature cannot restore
  await admin.post('/api/users', { username: 'owner1', full_name: 'Owner', role: 'OWNER', password: 'Owner#1234' });
  const owner = srv.client();
  await owner.login('owner1', 'Owner#1234');
  const rg1 = await srv.db.one(`SELECT id FROM stock_items WHERE item_code = 'RG-001'`);
  const ownerTry = await owner.post('/api/admin/restore', { ids: [rg1.id], reason: 'found it' }, PIN);
  assert.equal(ownerTry.status, 403);

  const ok = await admin.post('/api/admin/restore', { ids: [rg1.id], reason: 'found it' }, PIN);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.restoredCount, 1);
  assert.equal((await admin.get('/api/stock/by-code/RG-001')).status, 200);
});

// ---------------------------------------------------------------- import
test('import: keeps external tag numbers, reports duplicates, moves the counter past imported tags', async () => {
  const res = await admin.post('/api/excel/import', {
    rows: [
      { item_code: 'CH-0100', item_name: 'Imported chain', category: 'Chain', gross_wt: 12.5 },
      { item_code: 'CH-0100', item_name: 'Same tag twice', category: 'Chain', gross_wt: 3 },
      { item_code: 'CH-0101', item_name: '', gross_wt: 3 },
      { item_code: 'CH-100', item_name: 'Same number, other padding', category: 'Chain', gross_wt: 3 },
      { item_code: '00123', item_name: 'Plain number tag', category: 'Other', gross_wt: 1.2 }
    ]
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.inserted, 2);
  assert.equal(res.data.skippedCount, 3);
  assert.equal((await admin.get('/api/stock/next-code?category=Chain')).data.nextCode, 'CH-101');
  assert.equal((await admin.get('/api/stock/by-code/00123')).status, 200);
});

// ---------------------------------------------------------------- roles & features
test('roles: staff only gets enabled features; admin can switch features on', async () => {
  await admin.post('/api/users', { username: 'staff1', full_name: 'Staff One', role: 'STAFF', password: 'Staff#1234' });
  const staff = srv.client();
  assert.equal((await staff.login('staff1', 'Staff#1234')).status, 200);

  assert.deepEqual((await staff.get('/api/auth/me')).data.user.features, ['BILLING', 'STOCK', 'AUDIT']);
  assert.equal((await staff.get('/api/stock')).status, 200);
  assert.equal((await staff.get('/api/closing/summary')).status, 403);
  assert.equal((await staff.get('/api/users')).status, 403);
  assert.equal((await staff.post('/api/admin/retire', { ids: [1], reason: 'xyz' }, PIN)).status, 403);
  assert.equal((await staff.put('/api/settings', { rate_gold_916: '1' })).status, 403);
  assert.equal((await staff.post('/api/excel/import', { rows: [{ item_code: 'X-1', item_name: 'x', gross_wt: 1 }] })).status, 403);

  assert.equal((await admin.put('/api/users/features', { role: 'STAFF', feature_key: 'CLOSING', enabled: true })).status, 200);
  assert.equal((await staff.get('/api/closing/summary')).status, 200);

  // disabled user is logged out immediately
  const u = (await admin.get('/api/users')).data.find(x => x.username === 'staff1');
  await admin.patch(`/api/users/${u.id}`, { is_active: false });
  assert.equal((await staff.get('/api/stock')).status, 401);
});

test('settings: admin PIN is never returned and only an admin with the current PIN can change it', async () => {
  const s = await admin.get('/api/settings');
  assert.equal(s.data.settings.admin_pin, undefined);

  const owner = srv.client();
  await owner.login('owner1', 'Owner#1234');
  assert.equal((await owner.put('/api/settings', { rate_gold_916: '7600' })).status, 200);
  assert.equal((await owner.put('/api/settings', { admin_pin: '1111' })).status, 403);

  assert.equal((await admin.put('/api/settings', { admin_pin: '1111' })).status, 403); // no current PIN
  assert.equal((await admin.put('/api/settings', { admin_pin: '1111' }, PIN)).status, 200);
  assert.equal((await admin.post('/api/settings/verify-pin', { pin: '1111' })).status, 200);
  await admin.put('/api/settings', { admin_pin: '4321' }, { 'x-admin-pin': '1111' });
});

// ---------------------------------------------------------------- billing
test('billing: sells a piece once, deducts bulk stock, numbers bills, records cash, rejects retired items', async () => {
  const ring = (await admin.post('/api/stock', item({ item_name: 'Sale ring' }))).data.item;
  const bulk = (await admin.post('/api/stock', item({ item_name: 'Silver coins lot', category: 'Silver Coin', metal_type: 'Silver', stock_type: 'BULK', gross_wt: 100, stone_wt: 0, quantity: 10 }))).data.item;

  const line = (s, over = {}) => ({ stock_item_id: s.id, item_code: s.item_code, item_name: s.item_name, metal_type: s.metal_type, category: s.category, gross_wt: s.gross_wt, net_wt: s.net_wt, quantity: 1, rate_per_gram: 7450, line_total: 1000, ...over });

  const b1 = await admin.post('/api/billing/bills', { items: [line(ring), line(bulk, { gross_wt: 20, net_wt: 20, quantity: 2, line_total: 2000 })], pay_cash: 3000 });
  assert.equal(b1.status, 201);
  assert.equal(b1.data.bill_no, 'EST-0001');
  assert.equal(b1.data.subtotal, 3000);
  assert.equal(b1.data.items.length, 2);

  const ringNow = (await admin.get(`/api/stock/by-code/${ring.item_code}`)).data;
  assert.equal(ringNow.status, 'SOLD');
  const bulkNow = (await admin.get(`/api/stock/by-code/${bulk.item_code}`)).data;
  assert.equal(bulkNow.quantity, 8);
  assert.equal(bulkNow.net_wt, 80);

  const again = await admin.post('/api/billing/bills', { items: [line(ring)] });
  assert.equal(again.status, 400);
  assert.match(again.data.error, /already SOLD/);

  const cash = await admin.get('/api/ledgers/cash-book');
  assert.ok(cash.data.entries.some(e => e.ref_no === 'EST-0001' && e.amount === 3000));

  // retired items cannot be billed
  const temp = (await admin.post('/api/stock', item({ item_name: 'Retire me' }))).data.item;
  await admin.post('/api/admin/retire', { ids: [temp.id], reason: 'test retire' }, PIN);
  const retiredBill = await admin.post('/api/billing/bills', { items: [line(temp)] });
  assert.equal(retiredBill.status, 400);
  assert.match(retiredBill.data.error, /retired/);
});

test('billing: two counters selling the same piece at the same moment - only one succeeds', async () => {
  const ring = (await admin.post('/api/stock', item({ item_name: 'Race ring' }))).data.item;
  const body = { items: [{ stock_item_id: ring.id, item_code: ring.item_code, item_name: 'Race ring', metal_type: 'Gold 916', category: 'Ring', net_wt: 4.5, line_total: 500 }] };
  const [a, b] = await Promise.all([admin.post('/api/billing/bills', body), admin.post('/api/billing/bills', body)]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 400]);
});

// ---------------------------------------------------------------- closing & ledgers
test('closing: daily summary and close-day work in IST', async () => {
  const sum = await admin.get('/api/closing/summary');
  assert.equal(sum.status, 200);
  assert.match(sum.data.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof sum.data.gold.expected, 'number');
  assert.ok(sum.data.todaySales.bill_count >= 1);

  const close = await admin.post('/api/closing/close-day', { cash_actual: 3000, notes: 'test close' });
  assert.equal(close.status, 200);
  assert.equal(close.data.closing.closing_date, sum.data.date);
});

test('ledgers: karigar balance adds numbers (not text)', async () => {
  const k = (await admin.post('/api/ledgers/karigars', { name: 'Test Karigar' })).data;
  await admin.post(`/api/ledgers/karigars/${k.id}/transactions`, { txn_type: 'ISSUE_GOLD', gross_wt: 10, touch_percent: 91.6 });
  await admin.post(`/api/ledgers/karigars/${k.id}/transactions`, { txn_type: 'ISSUE_GOLD', gross_wt: 5, touch_percent: 100 });
  const list = await admin.get('/api/ledgers/karigars');
  const mine = list.data.find(x => x.id === k.id);
  assert.equal(mine.pendingPureWt, 14.16);
});

test('printing: server LAN printing is off unless enabled', async () => {
  const r = await admin.post('/api/printers/thermal/tcp-print', { ip: '192.168.1.50', port: 9100, mode: 'TEST' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /turned off/);
});

test('import: a full stock file (3,000 rows) goes in one upload', async () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    item_code: `BG-${String(i + 1).padStart(4, '0')}`, item_name: `Bangle ${i + 1}`, category: 'Bangle', metal_type: 'Gold 916', gross_wt: 10 + (i % 7), stone_wt: 0
  }));
  const res = await admin.post('/api/excel/import', { rows });
  assert.equal(res.status, 200);
  assert.equal(res.data.inserted, 3000);
  assert.equal(res.data.skippedCount, 0);
  assert.equal((await admin.get('/api/stock/next-code?category=Bangle')).data.nextCode, 'BG-3001');
});
