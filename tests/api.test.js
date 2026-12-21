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

// Metal left out: the category decides (an item's metal must match its category).
const item = (over = {}) => ({ item_name: 'Test Ring', category: 'Ring', gross_wt: 5, stone_wt: 0.5, va_percent: 12, ...over });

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

// ---------------------------------------------------------------- legacy categories & series
const next = async cat => (await admin.get(`/api/stock/next-code?category=${encodeURIComponent(cat)}`)).data.nextCode;

test('categories: shop categories are seeded and continue the old tag series', async () => {
  const cats = (await admin.get('/api/stock/categories')).data;
  const names = cats.map(c => c.name);
  for (const n of ['PAYALS', 'CHAIN', 'CHAIN 916', 'RING 916', '92.50 RING', 'THAGUDU ITEM', 'THALI ITEM 916', 'DOLLAR', 'STUD']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
  assert.ok(!names.includes('Ring'), 'old default categories are hidden from the dropdown');
  assert.equal(await next('PAYALS'), 'P1173');
  assert.equal(await next('CHAIN'), 'C445');
  assert.equal(await next('CHAIN 916'), 'C9012');
  assert.equal(await next('RING 916'), 'R9081');
  assert.equal(await next('92.50 RING'), '95R386'); // past the 92.50 rings held back for later
  assert.equal(await next('payals'), 'P1173'); // any letter case
  assert.equal((await admin.get('/api/stock/next-code?category=NOPE')).status, 404);
});

test('categories: silver and gold share a letter without ever colliding', async () => {
  const s = await admin.post('/api/stock', item({ category: 'CHAIN', item_name: 'Silver chain', metal_type: undefined }));
  assert.equal(s.status, 201);
  assert.equal(s.data.item.item_code, 'C445');
  assert.equal(s.data.item.metal_type, 'Silver'); // category default
  const g = await admin.post('/api/stock', item({ category: 'CHAIN 916', item_name: 'Gold chain', metal_type: undefined }));
  assert.equal(g.data.item.item_code, 'C9012');
  assert.equal(g.data.item.metal_type, 'Gold');
  assert.equal(g.data.item.purity, '916'); // the category's purity
  assert.equal(g.data.nextCode, 'C9013');

  // a gold tag typed in by hand moves only the gold counter
  assert.equal((await admin.post('/api/stock', item({ category: 'CHAIN 916', item_code: 'C9020' }))).status, 201);
  assert.equal(await next('CHAIN 916'), 'C9021');
  assert.equal(await next('CHAIN'), 'C446');

  // a number already taken by hand is skipped by the generator
  assert.equal((await admin.post('/api/stock', item({ category: 'CHAIN', item_code: 'C446' }))).status, 201);
  assert.equal(await next('CHAIN'), 'C447');
});

test('tags: same number without hyphen or with other padding is the same tag', async () => {
  assert.equal((await admin.post('/api/stock', item({ category: 'PAYALS', item_code: 'P050' }))).status, 201);
  for (const code of ['P50', 'P0050', 'P-050', 'p050 ']) {
    const r = await admin.post('/api/stock', item({ category: 'PAYALS', item_code: code }));
    assert.equal(r.status, 409, code);
    assert.match(r.data.error, /P050/);
  }
  assert.equal((await admin.post('/api/stock', item({ category: '92.50 RING', item_code: '95R001' }))).status, 201);
  assert.equal((await admin.post('/api/stock', item({ category: '92.50 RING', item_code: '95R1' }))).status, 409);
  // the database itself refuses a second spelling, even bypassing the API
  await assert.rejects(
    srv.db.run(`INSERT INTO stock_items (item_code, metal_type, category, category_prefix, item_name) VALUES ('P0050', 'Silver', 'PAYALS', 'P', 'x')`),
    /duplicate key/
  );
});

test('import: legacy rows keep tag, name, weight, purity and price as given', async () => {
  const rows = [
    { item_code: 'P083', item_name: 'TEST PAYAL A', category: 'PAYALS', metal_type: 'Silver', purity: '5', gross_wt: 49.9, stone_wt: 0, legacy_barcode: '90000001', legacy_id: 'L-0001', added_on: '2026-08-19' },
    { item_code: 'P391', item_name: 'TEST PAYAL B', category: 'PAYALS', metal_type: 'Silver', purity: '75', gross_wt: 177.8, stone_wt: 0.7, legacy_barcode: '90000002' },
    { item_code: '95R002', item_name: '92 50 RING', category: '92.50 RING', metal_type: 'Silver', purity: '92.5', gross_wt: 2.4, fixed_price: 1300, legacy_barcode: '90000003' },
    { item_code: 'GI001', item_name: 'TEST GIFT', category: 'GIFTED ITEM', gross_wt: '', fixed_price: 450 },
    { item_code: 'E9018', item_name: 'EARRING 916', category: 'Earring 916', metal_type: 'Gold 916', purity: '916', gross_wt: 2.01, status: 'SOLD', added_on: '2026-08-13' },
    { item_code: 'K001', item_name: 'Bad barcode', category: 'KADA', gross_wt: 5, legacy_barcode: '90000001' },
    { item_code: 'X001', item_name: 'No such category', category: 'NOT A CATEGORY', gross_wt: 5 },
    { item_code: 'J001', item_name: 'No weight no price', category: 'JIMMIKY', gross_wt: '' }
  ];
  const res = await admin.post('/api/excel/import', { rows });
  assert.equal(res.status, 200);
  assert.equal(res.data.inserted, 5);
  assert.deepEqual(res.data.skipped.map(s => s.item_code), ['K001', 'X001', 'J001']);
  assert.match(res.data.skipped[0].reason, /barcode 90000001 appears twice/);
  assert.match(res.data.skipped[1].reason, /Unknown category/);

  const p083 = await srv.db.one(`SELECT * FROM stock_items WHERE item_code = 'P083'`);
  assert.equal(p083.purity, '5'); // kept as-is
  assert.equal(p083.legacy_barcode, '90000001');
  assert.equal(p083.legacy_id, 'L-0001');
  assert.equal(p083.created_at.slice(0, 10), '2026-08-19');
  const p391 = await srv.db.one(`SELECT gross_wt, stone_wt, net_wt FROM stock_items WHERE item_code = 'P391'`);
  assert.deepEqual(p391, { gross_wt: 177.8, stone_wt: 0.7, net_wt: 177.1 });
  const ring = (await admin.get('/api/stock/by-code/95R002')).data;
  assert.equal(ring.fixed_price, 1300);
  const gift = await srv.db.one(`SELECT gross_wt, fixed_price, metal_type FROM stock_items WHERE item_code = 'GI001'`);
  assert.deepEqual(gift, { gross_wt: 0, fixed_price: 450, metal_type: 'Silver' });
  const sold = await srv.db.one(`SELECT status, sold_at, category FROM stock_items WHERE item_code = 'E9018'`);
  assert.equal(sold.status, 'SOLD');
  assert.ok(sold.sold_at);
  assert.equal(sold.category, 'EARRING 916'); // matched to the category list

  // the sold tag is reserved: cannot be billed, cannot be typed again
  const bill = await admin.post('/api/billing/bills', { items: [{ stock_item_id: (await admin.get('/api/stock/by-code/E9018')).data.id, item_code: 'E9018', item_name: 'x', net_wt: 2, line_total: 100 }] });
  assert.equal(bill.status, 400);
  assert.equal((await admin.post('/api/stock', item({ category: 'EARRING 916', item_code: 'E9018' }))).status, 409);

  // loading the same file again adds nothing
  const again = await admin.post('/api/excel/import', { rows });
  assert.equal(again.data.inserted, 0);

  // a legacy barcode can belong to one item only
  const bc = await admin.post('/api/excel/import', { rows: [{ item_code: 'K002', item_name: 'x', category: 'KADA', gross_wt: 5, legacy_barcode: '90000002' }] });
  assert.equal(bc.data.inserted, 0);
  assert.match(bc.data.skipped[0].reason, /already belongs to P391/);
});

test('categories: staff can not add one by default, and a code can belong to one category only', async () => {
  await admin.post('/api/users', { username: 'catstaff0', full_name: 'Cat Staff', role: 'STAFF', password: 'Staff#1234' });
  const staff = srv.client();
  await staff.login('catstaff0', 'Staff#1234');
  assert.equal((await staff.post('/api/stock/categories', { name: 'NOSE PIN', prefix: 'NP' })).status, 403);

  const clash = await admin.post('/api/stock/categories', { name: 'COPPER CHAIN', prefix: 'TI', metal_type: 'Silver' });
  assert.equal(clash.status, 409);
  assert.match(clash.data.error, /Code TI is already used by THAGUDU ITEM|Code TI is already used by THALI ITEM 916/);
  assert.equal((await admin.post('/api/stock/categories', { name: 'payals', prefix: 'PY' })).status, 409);

  const np = await admin.post('/api/stock/categories', { name: 'Nose Pin 916', prefix: 'NP', metal_type: 'Gold 916', series_start: 9001, min_digits: 4 });
  assert.equal(np.status, 201);
  assert.equal(np.data.name, 'NOSE PIN 916');
  assert.equal(np.data.next_code, 'NP9001');
});

// ---------------------------------------------------------------- staff audit
test('audit: scans record the logged-in user, find a tag however it is written, and stop after Complete', async () => {
  const piece = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_code: 'K0500', item_name: 'Audit kada', tray_location: 'AUDIT TRAY' }))).data.item;
  const lot = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_code: 'K501', item_name: 'Audit lot', stock_type: 'BULK', quantity: 3, gross_wt: 30, stone_wt: 0, tray_location: 'AUDIT TRAY' }))).data.item;

  await admin.post('/api/users', { username: 'auditor', full_name: 'Audit Person', role: 'STAFF', password: 'Audit#1234' });
  const staff = srv.client();
  assert.equal((await staff.login('auditor', 'Audit#1234')).status, 200);

  const s = (await staff.post('/api/audit/sessions', { title: 'Test audit', tray_filter: 'AUDIT TRAY' })).data;
  assert.equal(s.started_by, 'Audit Person');

  // the body cannot fake the scanner's name; K500 finds K0500
  const sc = await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'k500', scanned_by: 'Someone Else' });
  assert.equal(sc.status, 201);
  assert.equal(sc.data.item.id, piece.id);
  assert.equal(sc.data.scan.scanned_by, 'Audit Person');
  const dup = await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K-500' });
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /Already scanned by Audit Person/);

  // a lot counts one piece per scan, up to its quantity
  for (let i = 1; i <= 3; i++) {
    const r = await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K501' });
    assert.equal(r.status, 201);
    assert.equal(r.data.pieces_found, i);
  }
  let sum = (await staff.get(`/api/audit/sessions/${s.id}/summary`)).data;
  assert.equal(sum.totalExpected, 2);
  assert.equal(sum.totalScanned, 2);
  assert.equal(sum.expectedPieces, 4);
  assert.equal(sum.foundPieces, 4);
  const over = await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K501' });
  assert.equal(over.status, 409);
  assert.match(over.data.error, /All 3 pieces/);
  assert.equal(lot.quantity, 3);

  assert.equal((await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K9999' })).status, 404);

  const done = await staff.post(`/api/audit/sessions/${s.id}/complete`);
  assert.equal(done.status, 200);
  assert.equal(done.data.session.status, 'COMPLETED');
  assert.equal(done.data.session.completed_by, 'Audit Person');
  assert.equal(done.data.totalMissing, 0);
  assert.equal(done.data.staffCounts['Audit Person'], 2);
  assert.equal((await staff.post(`/api/audit/sessions/${s.id}/complete`)).status, 400);
  const late = await staff.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K0500' });
  assert.equal(late.status, 400);
  assert.match(late.data.error, /already completed/);
});

test('audit: a partly counted lot is listed as missing with pieces found', async () => {
  const s = (await admin.post('/api/audit/sessions', { title: 'Lot audit', tray_filter: 'AUDIT TRAY' })).data;
  await admin.post(`/api/audit/sessions/${s.id}/scan`, { item_code: 'K501' });
  const sum = (await admin.get(`/api/audit/sessions/${s.id}/summary`)).data;
  const lotRow = sum.missing.find(m => m.item_code === 'K501');
  assert.equal(lotRow.pieces_found, 1);
  assert.equal(lotRow.pieces_needed, 3);
  // "mark found" on a lot counts every piece
  await admin.post(`/api/audit/sessions/${s.id}/scan`, { stock_item_id: lotRow.id, scan_method: 'MANUAL_MARK_FOUND' });
  const after = (await admin.get(`/api/audit/sessions/${s.id}/summary`)).data;
  assert.ok(after.scanned.some(x => x.item_code === 'K501'));
  await admin.post(`/api/audit/sessions/${s.id}/complete`);
});

// ---------------------------------------------------------------- editing items
test('edit: changes are saved with history; tag, sold items and SOLD status are locked', async () => {
  const it = (await admin.post('/api/stock', item({ category: 'PAYALS', metal_type: 'Silver', item_name: 'Edit payal', purity: '5', gross_wt: 40, stone_wt: 0 }))).data.item;
  assert.equal(it.row_version, 1);

  const r = await admin.patch(`/api/stock/${it.id}`, { purity: '75', gross_wt: '41.5', stone_wt: '0.5', item_code: 'P1', row_version: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.data.item.item_code, it.item_code); // tag ignored
  assert.equal(r.data.item.purity, '75');
  assert.equal(r.data.item.net_wt, 41);
  assert.equal(r.data.item.row_version, 2);
  assert.deepEqual(r.data.changes.map(c => c.field).sort(), ['gross_wt', 'net_wt', 'purity', 'stone_wt']);

  // a stale form is refused
  const stale = await admin.patch(`/api/stock/${it.id}`, { purity: '925', row_version: 1 });
  assert.equal(stale.status, 409);

  const h = await admin.get(`/api/stock/${it.id}/history`);
  assert.equal(h.status, 200);
  const purity = h.data.history.find(x => x.field === 'purity');
  assert.equal(purity.old_value, '5');
  assert.equal(purity.new_value, '75');
  assert.equal(purity.changed_by, 'admin');
  assert.equal(purity.source, 'EDIT');

  // bad values
  assert.equal((await admin.patch(`/api/stock/${it.id}`, { status: 'SOLD' })).status, 400);
  assert.equal((await admin.patch(`/api/stock/${it.id}`, { gross_wt: 'abc' })).status, 400);
  assert.equal((await admin.patch(`/api/stock/${it.id}`, { stone_wt: 99 })).status, 400);
  assert.equal((await admin.patch(`/api/stock/${it.id}`, { category: 'NO SUCH' })).status, 400);
  assert.equal((await admin.patch(`/api/stock/${it.id}`, { item_name: ' ' })).status, 400);

  // sold item is locked
  await admin.post('/api/billing/bills', { items: [{ stock_item_id: it.id, item_code: it.item_code, item_name: 'x', net_wt: 41, line_total: 100 }] });
  const sold = await admin.patch(`/api/stock/${it.id}`, { purity: '925' });
  assert.equal(sold.status, 409);
  assert.match(sold.data.error, /sold/);
});

test('edit: staff need the Edit Existing Items switch; owner has it', async () => {
  const it = (await admin.post('/api/stock', item({ category: 'PAYALS', metal_type: 'Silver', item_name: 'Perm payal', gross_wt: 10 }))).data.item;
  await admin.post('/api/users', { username: 'staff2', full_name: 'Staff Two', role: 'STAFF', password: 'Staff#2345' });
  const staff = srv.client();
  await staff.login('staff2', 'Staff#2345');
  assert.equal((await staff.patch(`/api/stock/${it.id}`, { purity: '75' })).status, 403);
  assert.equal((await staff.get(`/api/stock/${it.id}/history`)).status, 403);

  const owner = srv.client();
  await owner.login('owner1', 'Owner#1234');
  assert.equal((await owner.patch(`/api/stock/${it.id}`, { purity: '75' })).status, 200);

  await admin.put('/api/users/features', { role: 'STAFF', feature_key: 'STOCK_EDIT', enabled: true });
  assert.equal((await staff.patch(`/api/stock/${it.id}`, { purity: '925' })).status, 200);
  await admin.put('/api/users/features', { role: 'STAFF', feature_key: 'STOCK_EDIT', enabled: false });
});

// ---------------------------------------------------------------- Excel update
test('excel update: preview first, then saves only changed cells; unknown, sold and stale rows are held back', async () => {
  const a = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_name: 'XL kada A', purity: '5', gross_wt: 20, tray_location: 'XL TRAY' }))).data.item;
  const b = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_name: 'XL kada B', purity: '75', gross_wt: 21, tray_location: 'XL TRAY' }))).data.item;
  const c = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_name: 'XL kada C', purity: '75', gross_wt: 22, tray_location: 'XL TRAY' }))).data.item;

  const exp = await admin.get('/api/stock/export-for-edit?tray_location=XL%20TRAY&status=ALL');
  assert.equal(exp.status, 200);
  assert.equal(exp.data.rows.length, 3);
  const rows = exp.data.rows.map((r, i) => ({ ...r, _rowNum: i + 2 }));

  // untouched export: nothing changes
  const same = await admin.post('/api/excel/update', { rows, dryRun: true });
  assert.equal(same.data.counts.unchanged, 3);
  assert.equal(same.data.counts.changed, 0);

  const rowA = rows.find(r => r.item_code === a.item_code);
  const rowB = rows.find(r => r.item_code === b.item_code);
  const rowC = rows.find(r => r.item_code === c.item_code);
  rowA.purity = '75';
  rowA.gross_wt = '20.5';
  rowB.gross_wt = 'heavy';
  rowC.tray_location = 'NEW TRAY';
  // c is changed in the ERP after the export -> held back
  await admin.patch(`/api/stock/${c.id}`, { huid: 'ABC123' });
  const edited = [...rows, { item_code: 'K7777', row_version: 1, item_name: 'ghost' }];

  const preview = await admin.post('/api/excel/update', { rows: edited, dryRun: true });
  assert.equal(preview.status, 200);
  const byCode = Object.fromEntries(preview.data.rows.map(r => [r.item_code, r]));
  assert.equal(byCode[a.item_code].result, 'WILL_CHANGE');
  assert.deepEqual(byCode[a.item_code].changes.map(x => `${x.field}:${x.from}>${x.to}`).sort(), ['gross_wt:20>20.5', 'net_wt:19.5>20', 'purity:5>75']);
  assert.equal(byCode[b.item_code].result, 'ERROR');
  assert.match(byCode[b.item_code].reason, /not a number/);
  assert.equal(byCode[c.item_code].result, 'STALE');
  assert.equal(byCode.K7777.result, 'NOT_FOUND');
  // preview changed nothing
  assert.equal((await admin.get(`/api/stock/by-code/${a.item_code}`)).data.purity, '5');

  const saved = await admin.post('/api/excel/update', { rows: edited, dryRun: false });
  assert.equal(saved.data.counts.changed, 1);
  const aNow = (await admin.get(`/api/stock/by-code/${a.item_code}`)).data;
  assert.equal(aNow.purity, '75');
  assert.equal(aNow.net_wt, 20);
  assert.equal((await admin.get(`/api/stock/by-code/${c.item_code}`)).data.tray_location, 'XL TRAY');
  assert.equal((await admin.get('/api/stock/by-code/K7777')).status, 404);
  const h = (await admin.get(`/api/stock/${a.id}/history`)).data.history;
  assert.ok(h.some(x => x.field === 'purity' && x.source === 'EXCEL'));

  // uploading the same file again: row a is now stale (its version moved on)
  const again = await admin.post('/api/excel/update', { rows: edited, dryRun: true });
  assert.equal(again.data.rows.find(r => r.item_code === a.item_code).result, 'STALE');

  // sold item can't be changed; a row without row_version is held back
  await admin.post('/api/billing/bills', { items: [{ stock_item_id: b.id, item_code: b.item_code, item_name: 'x', net_wt: 21, line_total: 100 }] });
  const locked = await admin.post('/api/excel/update', { rows: [{ item_code: b.item_code, row_version: 99, purity: '1' }, { item_code: aNow.item_code, purity: '1' }], dryRun: true });
  assert.equal(locked.data.rows[0].result, 'LOCKED');
  assert.equal(locked.data.rows[1].result, 'STALE');
});

// ---------------------------------------------------------------- several pieces / bulk lots
test('pieces: several pieces get the next free tags, each with its own weight', async () => {
  const before = (await admin.get('/api/stock/next-code?category=CHAIN')).data.nextCode;
  const r = await admin.post('/api/stock/batch', {
    category: 'CHAIN', item_name: 'Rope chain', purity: '925', tray_location: 'T1',
    pieces: [{ gross_wt: 10.1 }, { gross_wt: 11.25, stone_wt: 0.25 }, { gross_wt: 9 }]
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.items.length, 3);
  assert.equal(r.data.items[0].item_code, before);
  const nums = r.data.items.map(i => Number(i.item_code.slice(1)));
  assert.deepEqual(nums, [nums[0], nums[0] + 1, nums[0] + 2]);
  assert.equal(r.data.items[1].net_wt, 11);
  assert.equal(r.data.items[0].metal_type, 'Silver');
  assert.equal(r.data.nextCode, `C${nums[0] + 3}`);

  const bad = await admin.post('/api/stock/batch', { category: 'CHAIN', item_name: 'x', pieces: [{ gross_wt: 5 }, { gross_wt: 0 }] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Row 2/);
  assert.equal((await admin.get('/api/stock/next-code?category=CHAIN')).data.nextCode, r.data.nextCode); // nothing used up
});

test('lots: quantity and weight are checked, real weight is deducted, leftovers are flagged', async () => {
  const lot = (await admin.post('/api/stock', item({ category: 'KADA', metal_type: 'Silver', item_name: 'Toe ring lot', stock_type: 'BULK', quantity: 4, gross_wt: 40, stone_wt: 0 }))).data.item;
  const line = over => ({ stock_item_id: lot.id, item_code: lot.item_code, item_name: lot.item_name, line_total: 100, ...over });

  const tooMany = await admin.post('/api/billing/bills', { items: [line({ quantity: 5, gross_wt: 10, net_wt: 10 })] });
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.data.error, /only 4 piece/);
  const tooHeavy = await admin.post('/api/billing/bills', { items: [line({ quantity: 1, gross_wt: 50, net_wt: 50 })] });
  assert.equal(tooHeavy.status, 400);

  // 2 pieces actually weighing 21.4 g
  assert.equal((await admin.post('/api/billing/bills', { items: [line({ quantity: 2, gross_wt: 21.4, net_wt: 21.4 })] })).status, 201);
  let now = (await admin.get(`/api/stock/by-code/${lot.item_code}`)).data;
  assert.equal(now.quantity, 2);
  assert.equal(now.gross_wt, 18.6);
  assert.equal(now.net_wt, 18.6);
  assert.equal(now.lot_check, '');

  // last 2 pieces weigh less than what is left -> lot stays open and is flagged
  assert.equal((await admin.post('/api/billing/bills', { items: [line({ quantity: 2, gross_wt: 18, net_wt: 18 })] })).status, 201);
  now = (await admin.get(`/api/stock/by-code/${lot.item_code}`)).data;
  assert.equal(now.status, 'AVAILABLE');
  assert.equal(now.quantity, 0);
  assert.equal(now.net_wt, 0.6);
  assert.match(now.lot_check, /All pieces sold but 0.600 g is left/);
  const flagged = await admin.get('/api/stock?status=NEEDS_CHECK');
  assert.ok(flagged.data.items.some(x => x.id === lot.id));
  assert.equal((await admin.get('/api/stock/filters')).data.summary.needs_check >= 1, true);

  // the shop checks it and clears the flag through an edit
  const fix = await admin.patch(`/api/stock/${lot.id}`, { gross_wt: 0.6, lot_check: '' });
  assert.equal(fix.status, 200);
  assert.equal(fix.data.item.lot_check, '');
});

// ---------------------------------------------------------------- metal: Gold / Silver / Imitation
test('metal: only Gold, Silver or Imitation; the karat lives in purity; imitation needs a price', async () => {
  // migration 005 moved the karat of the old gold categories into default_purity
  const cats = (await admin.get('/api/stock/categories?all=1')).data;
  const byName = n => cats.find(c => c.name === n);
  assert.deepEqual([byName('RING 916').metal_type, byName('RING 916').default_purity], ['Gold', '916']);
  assert.deepEqual([byName('Gold Coin').metal_type, byName('Gold Coin').default_purity], ['Gold', '24K']);
  assert.equal(byName('PAYALS').metal_type, 'Silver');
  assert.ok(cats.every(c => ['Gold', 'Silver'].includes(c.metal_type)));

  // an old-style metal name still works and keeps its karat as purity
  const k18 = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Gold 18K', purity: '', item_name: '18K ring' }));
  assert.equal(k18.status, 201);
  assert.deepEqual([k18.data.item.metal_type, k18.data.item.purity], ['Gold', '18K']);
  // purity typed by the user wins over the category default
  const typed = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Gold', purity: '18', item_name: 'typed purity' }));
  assert.equal(typed.data.item.purity, '18K');
  // gold purity is one the rate table knows; common spellings are stored in that form
  for (const [given, stored] of [['22K', '916'], ['91.6', '916'], ['22 ct', '916'], ['750', '18K'], ['999', '24K']]) {
    const r = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Gold', purity: given, item_name: `purity ${given}` }));
    assert.equal(r.data.item.purity, stored, given);
  }
  for (const given of ['75', '14K', 'abc']) {
    const r = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Gold', purity: given }));
    assert.equal(r.status, 400, given);
    assert.match(r.data.error, /Gold purity must be 916, 18K or 24K/);
  }
  // silver purity stays free text
  assert.equal((await admin.post('/api/stock', item({ category: 'PAYALS', metal_type: 'Silver', purity: '75' }))).data.item.purity, '75');
  // a bill line keeps the karat, since the metal is now just "Gold"
  const sale = await admin.post('/api/billing/bills', { items: [{
    stock_item_id: typed.data.item.id, item_code: typed.data.item.item_code, item_name: 'typed purity', metal_type: 'Gold',
    purity: '18K', category: 'RING 916', gross_wt: 5, net_wt: 4.5, quantity: 1, rate_per_gram: 6120, line_total: 30000
  }] });
  assert.equal(sale.status, 201);
  const billLine = await srv.db.one(`SELECT metal_type, purity FROM bill_items WHERE stock_item_id = ?`, [typed.data.item.id]);
  assert.deepEqual(billLine, { metal_type: 'Gold', purity: '18K' });

  const bad = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Platinum' }));
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Gold, Silver or Imitation/);

  // imitation: its own categories, never by weight
  const imiCat = await admin.post('/api/stock/categories', { name: 'Imitation Ring', metal_type: 'Imitation' });
  assert.equal(imiCat.status, 201);
  assert.deepEqual([imiCat.data.metal_type, imiCat.data.prefix, imiCat.data.next_code], ['Imitation', 'IR', 'IR001']);
  const wrongCat = await admin.post('/api/stock', item({ category: 'RING 916', metal_type: 'Imitation', fixed_price: 300 }));
  assert.equal(wrongCat.status, 400);
  assert.match(wrongCat.data.error, /Category RING 916 is for Gold items/);
  const noPrice = await admin.post('/api/stock', item({ category: 'IMITATION RING', metal_type: 'Imitation', item_name: 'AD ring' }));
  assert.equal(noPrice.status, 400);
  assert.match(noPrice.data.error, /fixed sale price/);
  const imi = await admin.post('/api/stock', item({ category: 'IMITATION RING', metal_type: 'imitation', item_name: 'AD ring', purity: '', fixed_price: 450, gross_wt: '' }));
  assert.equal(imi.status, 201);
  assert.equal(imi.data.item.metal_type, 'Imitation');
  assert.equal(imi.data.item.fixed_price, 450);
  const batch = await admin.post('/api/stock/batch', { category: 'IMITATION RING', metal_type: 'Imitation', item_name: 'AD set', pieces: [{ gross_wt: 1 }] });
  assert.equal(batch.status, 400);
  assert.match(batch.data.error, /Row 1: Imitation items need a fixed sale price/);

  // the Imitation filter and summary
  const list = await admin.get('/api/stock?metal_type=Imitation');
  assert.ok(list.data.items.length >= 1 && list.data.items.every(x => x.metal_type === 'Imitation'));
  assert.ok((await admin.get('/api/stock?metal_type=Gold')).data.items.every(x => x.metal_type === 'Gold'));
  assert.ok((await admin.get('/api/stock/filters')).data.summary.available_imitation_pcs >= 1);

  // edit: old-style name sets the karat when purity is blank; unknown metal and unpriced imitation refused
  const e1 = await admin.patch(`/api/stock/${k18.data.item.id}`, { metal_type: 'Gold 24K', purity: '' });
  assert.equal(e1.status, 200);
  assert.deepEqual([e1.data.item.metal_type, e1.data.item.purity], ['Gold', '24K']);
  assert.equal((await admin.patch(`/api/stock/${k18.data.item.id}`, { metal_type: 'Brass' })).status, 400);
  const badKarat = await admin.patch(`/api/stock/${k18.data.item.id}`, { purity: '75' });
  assert.equal(badKarat.status, 400);
  assert.match(badKarat.data.error, /Gold purity must be/);
  const e2 = await admin.patch(`/api/stock/${k18.data.item.id}`, { metal_type: 'Imitation', category: 'IMITATION RING' });
  assert.equal(e2.status, 400);
  assert.match(e2.data.error, /fixed sale price/);
  const e3 = await admin.patch(`/api/stock/${k18.data.item.id}`, { category: 'PAYALS' });
  assert.equal(e3.status, 400);
  assert.match(e3.data.error, /Category PAYALS is for Silver items/);
  assert.equal((await admin.patch(`/api/stock/${imi.data.item.id}`, { fixed_price: '' })).status, 400);

  // Excel import: same rules, row by row
  const res = await admin.post('/api/excel/import', { rows: [
    { item_code: 'R9901', item_name: 'Imported 18K', category: 'RING 916', metal_type: 'gold 18k', gross_wt: 3 },
    { item_code: 'R9902', item_name: 'Imported plain', category: 'RING 916', gross_wt: 3 },
    { item_code: 'R9903', item_name: 'Bad metal', category: 'RING 916', metal_type: 'Copper', gross_wt: 3 },
    { item_code: 'R9904', item_name: 'Wrong metal for category', category: 'RING 916', metal_type: 'Silver', gross_wt: 3 },
    { item_code: 'IR900', item_name: 'Unpriced imitation', category: 'IMITATION RING', gross_wt: 3 }
  ] });
  assert.equal(res.data.inserted, 2);
  assert.deepEqual(res.data.skipped.map(x => x.item_code), ['R9903', 'R9904', 'IR900']);
  assert.match(res.data.skipped[1].reason, /is for Gold items/);
  assert.match(res.data.skipped[2].reason, /fixed sale price/);
  const imported = await srv.db.all(`SELECT item_code, metal_type, purity FROM stock_items WHERE item_code IN ('R9901', 'R9902') ORDER BY item_code`);
  assert.deepEqual(imported, [
    { item_code: 'R9901', metal_type: 'Gold', purity: '18K' },
    { item_code: 'R9902', metal_type: 'Gold', purity: '916' }
  ]);

  // new categories store the metal in the new form
  const cat = await admin.post('/api/stock/categories', { name: 'Toe Ring 18K', prefix: 'TR', metal_type: 'Gold 18K', series_start: 9001, min_digits: 4 });
  assert.equal(cat.status, 201);
  assert.deepEqual([cat.data.metal_type, cat.data.default_purity], ['Gold', '18K']);
  assert.equal((await admin.post('/api/stock/categories', { name: 'Brass things', prefix: 'BT', metal_type: 'Brass' })).status, 400);
});

// ---------------------------------------------------------------- categories from the Stock page "+"
test('categories: who may add, no duplicate name or code, code made from the name', async () => {
  // code generated from the name; gold numbers from 9001, silver from 001
  const np = await admin.post('/api/stock/categories', { name: 'Nose Pin', metal_type: 'Gold' });
  assert.equal(np.status, 201);
  assert.deepEqual([np.data.prefix, np.data.default_purity, np.data.next_code], ['NO', '916', 'NO9001']); // initials NP already taken earlier
  const anklet = await admin.post('/api/stock/categories', { name: 'Kolusu', metal_type: 'Silver' });
  assert.deepEqual([anklet.data.prefix, anklet.data.next_code], ['KO', 'KO001']);

  // duplicates refused: same name (any case, any metal), or a code another category has (even the old shared ones)
  const dupName = await admin.post('/api/stock/categories', { name: 'nose pin', metal_type: 'Silver' });
  assert.equal(dupName.status, 409);
  assert.match(dupName.data.error, /already exists/);
  for (const code of ['KO', 'TI', 'NO', 'NP']) {
    const r = await admin.post('/api/stock/categories', { name: `Other ${code}`, prefix: code, metal_type: 'Silver' });
    assert.equal(r.status, 409, code);
    assert.match(r.data.error, new RegExp(`Code ${code} is already used by`));
  }
  assert.equal((await admin.post('/api/stock/categories', { name: 'Too long code', prefix: 'ABCDE', metal_type: 'Silver' })).status, 400);
  assert.equal((await admin.post('/api/stock/categories', { name: 'Too short code', prefix: 'Q', metal_type: 'Silver' })).status, 400);
  assert.equal((await admin.post('/api/stock/categories', { name: 'Bad karat', metal_type: 'Gold', default_purity: '14K' })).status, 400);

  // a generated code skips codes already used by tags in stock
  assert.equal((await admin.post('/api/stock', item({ category: 'KADA', item_code: 'MA001', item_name: 'typed tag' }))).status, 201);
  const mango = await admin.post('/api/stock/categories', { name: 'Mala', metal_type: 'Silver' });
  assert.notEqual(mango.data.prefix, 'MA');

  // permission: Owner may add by default, Staff may not until the admin turns it on
  for (const [username, role] of [['catowner', 'OWNER'], ['catstaff', 'STAFF']]) {
    assert.equal((await admin.post('/api/users', { username, full_name: username, role, password: 'Pass#12345' })).status, 201);
  }
  const owner = srv.client();
  await owner.login('catowner', 'Pass#12345');
  assert.equal((await owner.post('/api/stock/categories', { name: 'Owner cat', metal_type: 'Silver' })).status, 201);
  const staff = srv.client();
  await staff.login('catstaff', 'Pass#12345');
  assert.equal((await staff.post('/api/stock/categories', { name: 'Staff cat', metal_type: 'Silver' })).status, 403);
  assert.equal((await admin.put('/api/users/features', { role: 'STAFF', feature_key: 'CATEGORY_ADD', enabled: true })).status, 200);
  const staff2 = srv.client();
  await staff2.login('catstaff', 'Pass#12345');
  assert.equal((await staff2.post('/api/stock/categories', { name: 'Staff cat', metal_type: 'Silver' })).status, 201);
});

// ---------------------------------------------------------------- multi-row entry and imitation pricing
test('rows: preview of next tags, typed tags, HUID per row; nothing used up on error', async () => {
  const preview = (await admin.get('/api/stock/next-codes?category=KADA&count=3')).data.codes;
  assert.equal(preview.length, 3);
  const n0 = Number(preview[0].slice(1));
  assert.deepEqual(preview.map(c => Number(c.slice(1))), [n0, n0 + 1, n0 + 2]);

  // row 2 types a tag far ahead; rows 1 and 3 take the next free tags in order
  const typed = `K${n0 + 50}`;
  const r = await admin.post('/api/stock/batch', {
    category: 'KADA', item_name: 'Rows kada', purity: '925', tray_location: 'ROWS', purchase_price: 900,
    pieces: [{ gross_wt: 10, huid: 'ab12cd' }, { gross_wt: 11, item_code: typed.toLowerCase() }, { gross_wt: 12, item_name: 'Special kada' }]
  });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.items.map(i => i.item_code), [preview[0], typed, preview[1]]);
  assert.equal(r.data.items[0].huid, 'AB12CD');
  assert.equal(r.data.items[2].item_name, 'Special kada');
  assert.ok(r.data.items.every(i => i.purchase_price === 900 && i.pricing_mode === 'WEIGHT'));

  // the same tag twice in one save (any spelling), or a tag already in stock, is refused
  const nextBefore = (await admin.get('/api/stock/next-codes?category=KADA&count=1')).data.codes[0];
  assert.equal(nextBefore, `K${n0 + 51}`); // new numbers continue above every tag, typed ones too
  const twice = await admin.post('/api/stock/batch', { category: 'KADA', item_name: 'x', pieces: [{ gross_wt: 1, item_code: 'K9500' }, { gross_wt: 1, item_code: 'K09500' }] });
  assert.equal(twice.status, 400);
  assert.match(twice.data.error, /Row 2: tag K09500 is also on row 1/);
  const taken = await admin.post('/api/stock/batch', { category: 'KADA', item_name: 'x', pieces: [{ gross_wt: 1 }, { gross_wt: 1, item_code: typed }] });
  assert.equal(taken.status, 409);
  assert.equal((await admin.get('/api/stock/next-codes?category=KADA&count=1')).data.codes[0], nextBefore); // nothing used up
});

test('imitation: fixed MRP (top or per row) or gram rate; pricing mode follows the price', async () => {
  await admin.post('/api/stock/categories', { name: 'Imitation Set', metal_type: 'Imitation', prefix: 'IM' });

  // fixed price: top MRP for every row unless the row has its own; name falls back to the category
  const fixed = await admin.post('/api/stock/batch', {
    category: 'IMITATION SET', metal_type: 'Imitation', pricing_mode: 'FIXED', fixed_price: 700, purchase_price: 400,
    pieces: [{}, { fixed_price: 950, item_name: 'Bridal set' }]
  });
  assert.equal(fixed.status, 201);
  assert.deepEqual(fixed.data.items.map(i => [i.item_code, i.item_name, i.fixed_price, i.pricing_mode]), [
    ['IM001', 'IMITATION SET', 700, 'FIXED'],
    ['IM002', 'Bridal set', 950, 'FIXED']
  ]);
  assert.equal(fixed.data.items[0].purchase_price, 400);
  assert.equal(fixed.data.items[0].va_percent, 0);

  // gram rate: weight x rate becomes the fixed sale price; weight and rate are required
  const gram = await admin.post('/api/stock/batch', {
    category: 'IMITATION SET', metal_type: 'Imitation', pricing_mode: 'GRAM_RATE', rate_per_gram: 45.5,
    pieces: [{ gross_wt: 10 }, { gross_wt: 3.333 }]
  });
  assert.equal(gram.status, 201);
  assert.deepEqual(gram.data.items.map(i => [i.fixed_price, i.pricing_mode, i.sale_rate_per_gram, i.gross_wt]), [
    [455, 'GRAM_RATE', 45.5, 10],
    [151.65, 'GRAM_RATE', 45.5, 3.333]
  ]);
  const noRate = await admin.post('/api/stock/batch', { category: 'IMITATION SET', metal_type: 'Imitation', pricing_mode: 'GRAM_RATE', pieces: [{ gross_wt: 1 }] });
  assert.match(noRate.data.error, /rate per gram/);
  const noWt = await admin.post('/api/stock/batch', { category: 'IMITATION SET', metal_type: 'Imitation', pricing_mode: 'GRAM_RATE', rate_per_gram: 40, pieces: [{}] });
  assert.match(noWt.data.error, /Row 1: enter the weight/);

  // the mode follows the price on edit: a gold item given a price becomes FIXED, cleared -> WEIGHT
  const ring = (await admin.post('/api/stock', item({ category: 'RING 916', item_name: 'mode ring' }))).data.item;
  assert.equal(ring.pricing_mode, 'WEIGHT');
  const priced = await admin.patch(`/api/stock/${ring.id}`, { fixed_price: 25000, purchase_price: 21000 });
  assert.deepEqual([priced.data.item.pricing_mode, priced.data.item.purchase_price], ['FIXED', 21000]);
  assert.equal((await admin.patch(`/api/stock/${ring.id}`, { fixed_price: '' })).data.item.pricing_mode, 'WEIGHT');
  // a gram-rate item keeps its mode when its price is corrected
  const g0 = gram.data.items[0];
  const fixedUp = await admin.patch(`/api/stock/${g0.id}`, { fixed_price: 460 });
  assert.deepEqual([fixedUp.data.item.pricing_mode, fixedUp.data.item.fixed_price], ['GRAM_RATE', 460]);
});

// ---------------------------------------------------------------- tag print log
test('print log: sending tags to the printer is recorded, exported, and does not block an Excel update', async () => {
  const a = (await admin.post('/api/stock', item({ category: 'KADA', item_name: 'Print kada', tray_location: 'PRINT TRAY' }))).data.item;
  const b = (await admin.post('/api/stock', item({ category: 'KADA', item_name: 'Print kada 2', tray_location: 'PRINT TRAY' }))).data.item;

  // before any print: created time is exported, printed time is blank
  let exp = (await admin.get('/api/stock/export-for-edit?tray_location=PRINT%20TRAY')).data.rows;
  const rowA = exp.find(r => r.item_code === a.item_code);
  assert.match(rowA.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(rowA.last_printed_at, null);
  assert.equal(rowA.print_count, 0);

  assert.equal((await admin.post('/api/stock/print-log', { items: [{ id: a.id, copies: 3 }, { id: b.id }, { id: 999999 }] })).data.logged, 2);
  assert.equal((await admin.post('/api/stock/print-log', { items: [{ id: a.id }] })).status, 201);
  assert.equal((await admin.post('/api/stock/print-log', { items: [] })).status, 400);

  exp = (await admin.get('/api/stock/export-for-edit?tray_location=PRINT%20TRAY')).data.rows;
  const afterA = exp.find(r => r.item_code === a.item_code);
  assert.match(afterA.last_printed_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(afterA.print_count, 4);
  assert.equal(afterA.row_version, a.row_version); // printing does not change the item

  // the exported file goes straight back in: reference columns are ignored, nothing is held back
  const back = await admin.post('/api/excel/update', { rows: exp.map(r => ({ ...r, item_name: r.item_name + ' X' })), dryRun: false });
  assert.equal(back.status, 200);
  const nowA = (await admin.get(`/api/stock/by-code/${a.item_code}`)).data;
  assert.equal(nowA.item_name, 'Print kada X');

  const hist = (await admin.get(`/api/stock/${a.id}/history`)).data;
  assert.deepEqual(hist.prints.map(p => [p.copies, p.printed_by]), [[1, 'admin'], [3, 'admin']]);
});

// ---------------------------------------------------------------- audit by metal, retire-page scan
test('audit: metal then category narrows the expected items; the audit remembers its metal', async () => {
  await admin.post('/api/stock', item({ category: 'RING 916', item_name: 'Metal audit ring', tray_location: 'METAL TRAY' }));
  await admin.post('/api/stock', item({ category: 'KADA', item_name: 'Metal audit kada', tray_location: 'METAL TRAY' }));
  // an older-style row still counts as gold
  await srv.db.run(`INSERT INTO stock_items (item_code, metal_type, category, category_prefix, item_name, tray_location, gross_wt, net_wt)
                    VALUES ('R9990', 'Gold 916', 'RING 916', 'R', 'Old style ring', 'METAL TRAY', 1, 1)`);

  const s = (await admin.post('/api/audit/sessions', { title: 'Gold only', tray_filter: 'METAL TRAY', metal_filter: 'Gold' })).data;
  assert.equal(s.metal_filter, 'Gold');
  const gold = (await admin.get(`/api/audit/sessions/${s.id}/summary`)).data;
  assert.equal(gold.totalExpected, 2);
  assert.ok(gold.missing.every(x => x.metal_type.startsWith('Gold')));

  const silver = (await admin.get(`/api/audit/sessions/${s.id}/summary?tray=METAL%20TRAY&metal=Silver&category=KADA`)).data;
  assert.equal(silver.totalExpected, 1);
  assert.equal(silver.missing[0].item_name, 'Metal audit kada');
  assert.equal((await admin.get(`/api/audit/sessions/${s.id}/summary?tray=METAL%20TRAY&metal=Silver&category=RING%20916`)).data.totalExpected, 0);
  const bad = (await admin.post('/api/audit/sessions', { title: 'x', metal_filter: 'Brass' })).data;
  assert.equal(bad.metal_filter, 'ALL');
  await admin.post(`/api/audit/sessions/${s.id}/complete`);
  await admin.post(`/api/audit/sessions/${bad.id}/complete`);
});

test('retire page: a scanned tag is found in any spelling, retired items too', async () => {
  const it = (await admin.post('/api/stock', item({ category: 'KADA', item_code: 'K7070', item_name: 'Scan to retire' }))).data.item;
  const hit = await admin.get('/api/admin/stock/by-tag/k-7070', PIN);
  assert.equal(hit.status, 200);
  assert.equal(hit.data.id, it.id);
  assert.equal((await admin.get('/api/admin/stock/by-tag/K99999', PIN)).status, 404);
  assert.equal((await admin.get('/api/admin/stock/by-tag/K7070')).status, 403); // PIN still required
  await admin.post('/api/admin/retire', { ids: [it.id], reason: 'scan test' }, PIN);
  const retired = await admin.get('/api/admin/stock/by-tag/K7070', PIN);
  assert.ok(retired.data.retired_at);
});

// ---------------------------------------------------------------- tag templates
test('tag templates: defaults per metal, save / validate / one default, permissions, print log names the template', async () => {
  let list = (await admin.get('/api/tag-templates')).data;
  for (const m of ['Gold', 'Silver', 'Imitation']) {
    const d = list.find(t => t.metal_type === m && t.is_default);
    assert.ok(d, `default ${m} template`);
    assert.equal(d.width_mm, 80);
    assert.equal(d.height_mm, 11);
    assert.equal(d.tail_mm, 30);
    assert.ok(d.elements.some(e => e.type === 'barcode'));
  }
  const goldDefault = list.find(t => t.metal_type === 'Gold' && t.is_default);

  const body = {
    name: 'Gold Ring Big', metal_type: 'Gold', width_mm: 80, height_mm: 11, tail_mm: 30, is_default: true,
    elements: [
      { type: 'field', field: 'gross_wt', prefix: 'G:', x: 1, y: 0.5, w: 15, h: 3, font_pt: 8, bold: true, align: 'left', decimals: 3 },
      { type: 'text', text: 'AMS', x: 26, y: 0.5, w: 10, h: 3, font_pt: 7, bold: true },
      { type: 'barcode', x: 26, y: 6, w: 23, h: 4 }
    ]
  };
  const made = await admin.post('/api/tag-templates', body);
  assert.equal(made.status, 201);
  assert.equal(made.data.elements[2].field, 'item_code');
  list = (await admin.get('/api/tag-templates')).data;
  assert.equal(list.filter(t => t.metal_type === 'Gold' && t.is_default).length, 1);
  assert.equal(list.find(t => t.id === goldDefault.id).is_default, false);

  assert.equal((await admin.post('/api/tag-templates', { ...body, name: 'gold ring big' })).status, 409);
  assert.equal((await admin.post('/api/tag-templates', { ...body, name: 'x', elements: [{ ...body.elements[0], field: 'password_hash' }] })).status, 400);
  assert.equal((await admin.post('/api/tag-templates', { ...body, name: 'x', elements: [{ ...body.elements[0], x: 60 }] })).status, 400); // past the printable 50 mm
  assert.equal((await admin.post('/api/tag-templates', { ...body, name: 'x', tail_mm: 80 })).status, 400);
  assert.equal((await admin.post('/api/tag-templates', { ...body, name: '' })).status, 400);

  const upd = await admin.put(`/api/tag-templates/${made.data.id}`, { ...made.data, name: 'Gold Ring Tag 2', is_default: false });
  assert.equal(upd.data.name, 'Gold Ring Tag 2');
  await admin.put(`/api/tag-templates/${goldDefault.id}`, { ...goldDefault, is_default: true });

  // staff without Tag Designer can read (to print) but not change templates
  const staff = srv.client();
  await staff.login('catstaff0', 'Staff#1234');
  assert.equal((await staff.get('/api/tag-templates')).status, 200);
  assert.equal((await staff.post('/api/tag-templates', { ...body, name: 'staff tpl' })).status, 403);
  assert.equal((await staff.del(`/api/tag-templates/${made.data.id}`)).status, 403);

  const it = (await admin.post('/api/stock', item({ category: 'KADA', item_name: 'Template print' }))).data.item;
  await admin.post('/api/stock/print-log', { items: [{ id: it.id }], template_name: 'Gold Ring Tag 2' });
  assert.equal((await admin.get(`/api/stock/${it.id}/history`)).data.prints[0].template_name, 'Gold Ring Tag 2');

  assert.equal((await admin.del(`/api/tag-templates/${made.data.id}`)).status, 200);
  assert.equal((await admin.del(`/api/tag-templates/${made.data.id}`)).status, 404);
});

test('retire page: metal and tray filters, and the true total', async () => {
  await admin.post('/api/stock', item({ category: 'RING 916', item_name: 'Retire filter ring', tray_location: 'RF TRAY' }));
  await admin.post('/api/stock', item({ category: 'KADA', item_name: 'Retire filter kada', tray_location: 'RF TRAY' }));
  const gold = (await admin.get('/api/admin/stock?tray=RF%20TRAY&metal=Gold', PIN)).data;
  assert.deepEqual(gold.items.map(i => i.item_name), ['Retire filter ring']);
  assert.equal(gold.total, 1);
  const silver = (await admin.get('/api/admin/stock?tray=RF%20TRAY&metal=Silver', PIN)).data;
  assert.deepEqual(silver.items.map(i => i.item_name), ['Retire filter kada']);
  assert.equal((await admin.get('/api/admin/stock?tray=RF%20TRAY', PIN)).data.total, 2);
  assert.equal((await admin.get('/api/admin/stock?tray=RF%20TRAY&metal=Imitation', PIN)).data.total, 0);
});
