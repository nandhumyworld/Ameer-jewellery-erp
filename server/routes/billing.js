const express = require('express');
const { db, todayIST } = require('../db');

const router = express.Router();

// Number generators run inside the caller's transaction with an advisory lock,
// so two counters billing at the same moment never get the same number.
async function nextNumber(t, table, col, prefix) {
  await db.lock(t, `seq:${table}:${prefix}`);
  const year = todayIST().slice(0, 4);
  const rows = await t.all(`SELECT ${col} AS val FROM ${table} WHERE ${col} LIKE ?`, [`${prefix}-${year}-%`]);
  let max = 0;
  const rx = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  for (const r of rows) {
    const m = String(r.val).match(rx);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${year}-${String(max + 1).padStart(3, '0')}`;
}

async function nextEstimateBillNo(t) {
  await db.lock(t, 'seq:bills:EST');
  const rows = await t.all(`SELECT bill_no FROM bills WHERE bill_no LIKE 'EST-%'`);
  let max = 0;
  for (const r of rows) {
    const m = String(r.bill_no).match(/^EST-(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `EST-${String(max + 1).padStart(4, '0')}`;
}

const withItems = r => ({ ...r, items: Array.isArray(r.items_json) ? r.items_json : [] });

// --- ESTIMATES (80mm slip without deducting stock) ---
router.get('/estimates', async (req, res) => {
  const { status = 'ALL' } = req.query;
  const rows = status !== 'ALL'
    ? await db.all(`SELECT * FROM estimates WHERE status = ? ORDER BY id DESC LIMIT 100`, [status])
    : await db.all(`SELECT * FROM estimates ORDER BY id DESC LIMIT 100`);
  res.json(rows.map(withItems));
});

router.post('/estimates', async (req, res) => {
  const { customer_name = 'Walk-in Customer', customer_phone = '', items = [], subtotal = 0, old_gold_total = 0, net_total = 0 } = req.body || {};
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Add at least one item to generate an Estimate Slip' });

  const created = await db.tx(async t => {
    const estimate_no = await nextNumber(t, 'estimates', 'estimate_no', 'EST');
    return t.one(
      `INSERT INTO estimates (estimate_no, customer_name, customer_phone, items_json, subtotal, old_gold_total, net_total, status, created_by)
       VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, 'OPEN', ?) RETURNING *`,
      [
        estimate_no,
        String(customer_name || 'Walk-in Customer').trim(),
        String(customer_phone || '').trim(),
        JSON.stringify(items),
        Number(subtotal) || 0,
        Number(old_gold_total) || 0,
        Number(net_total) || 0,
        req.user.username
      ]
    );
  });
  res.status(201).json(withItems(created));
});

router.patch('/estimates/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body || {};
  if (!['OPEN', 'CONVERTED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  await db.run(`UPDATE estimates SET status = ? WHERE id = ?`, [status, id]);
  res.json({ ok: true });
});

// --- CUSTOMER ORDERS / ADVANCE BOOKING ---
router.get('/orders', async (req, res) => {
  const { status = 'ALL', search = '' } = req.query;
  const where = [];
  const params = [];
  if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where.push(`(order_no ILIKE ? OR customer_name ILIKE ? OR customer_phone ILIKE ?)`);
    params.push(q, q, q);
  }
  const sql = `SELECT * FROM customer_orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`;
  res.json(await db.all(sql, params));
});

router.post('/orders', async (req, res) => {
  const {
    customer_name,
    customer_phone,
    metal_type = 'Gold 916',
    item_description,
    estimated_wt = 0,
    advance_amount = 0,
    payment_mode = 'CASH',
    is_rate_locked = false,
    locked_rate = 0,
    delivery_date = '',
    notes = ''
  } = req.body || {};

  if (!customer_name || !customer_phone || !item_description) {
    return res.status(400).json({ error: 'Customer Name, Phone, and Item Description are required' });
  }
  const advAmt = Number(parseFloat(advance_amount) || 0);
  const delivery = /^\d{4}-\d{2}-\d{2}$/.test(String(delivery_date)) ? delivery_date : null;

  const order = await db.tx(async t => {
    const order_no = await nextNumber(t, 'customer_orders', 'order_no', 'ORD');
    const created = await t.one(
      `INSERT INTO customer_orders (
         order_no, customer_name, customer_phone, metal_type, item_description,
         estimated_wt, advance_amount, payment_mode, is_rate_locked, locked_rate, delivery_date, status, notes, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?) RETURNING *`,
      [
        order_no,
        String(customer_name).trim(),
        String(customer_phone).trim(),
        metal_type,
        String(item_description).trim(),
        Number(parseFloat(estimated_wt) || 0),
        advAmt,
        payment_mode,
        is_rate_locked ? 1 : 0,
        is_rate_locked ? Number(parseFloat(locked_rate) || 0) : 0,
        delivery,
        String(notes || '').trim(),
        req.user.username
      ]
    );

    if (advAmt > 0 && payment_mode === 'CASH') {
      await t.run(
        `INSERT INTO cash_book (entry_type, category, description, amount, ref_no, created_by)
         VALUES ('RECEIPT', 'Customer Advance', ?, ?, ?, ?)`,
        [`Advance from ${customer_name} (${order_no})`, advAmt, order_no, req.user.username]
      );
    }
    return created;
  });

  res.status(201).json(order);
});

router.patch('/orders/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = await db.one(`SELECT * FROM customer_orders WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'Order not found' });
  const status = req.body.status ?? existing.status;
  if (!['PENDING', 'READY', 'ADJUSTED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  const updated = await db.one(
    `UPDATE customer_orders SET status = ?, notes = ? WHERE id = ? RETURNING *`,
    [status, req.body.notes ?? existing.notes, id]
  );
  res.json(updated);
});

// --- ESTIMATE BILLS (sole billing workflow, deducts stock) ---
router.get('/bills', async (req, res) => {
  const { search = '', from = '', to = '' } = req.query;
  const where = [];
  const params = [];
  if (String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where.push(`(bill_no ILIKE ? OR customer_name ILIKE ? OR customer_phone ILIKE ?)`);
    params.push(q, q, q);
  }
  if (from) {
    where.push(`created_at::date >= ?::date`);
    params.push(from);
  }
  if (to) {
    where.push(`created_at::date <= ?::date`);
    params.push(to);
  }
  const sql = `SELECT * FROM bills ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`;
  const bills = await db.all(sql, params);
  if (!bills.length) return res.json([]);

  const items = await db.all(`SELECT * FROM bill_items WHERE bill_id = ANY(?::bigint[]) ORDER BY id`, [bills.map(b => b.id)]);
  const byBill = new Map();
  for (const it of items) {
    if (!byBill.has(it.bill_id)) byBill.set(it.bill_id, []);
    byBill.get(it.bill_id).push(it);
  }
  res.json(bills.map(b => ({ ...b, items: byBill.get(b.id) || [] })));
});

router.get('/bills/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const bill = await db.one(`SELECT * FROM bills WHERE id = ?`, [id]);
  if (!bill) return res.status(404).json({ error: 'Bill not found' });
  const items = await db.all(`SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id`, [id]);
  const oldGold = await db.all(`SELECT * FROM old_gold_ledger WHERE bill_no = ?`, [bill.bill_no]);
  res.json({ ...bill, items, oldGold });
});

class BillError extends Error {}

router.post('/bills', async (req, res) => {
  const {
    customer_name = 'Walk-in Customer',
    customer_phone = '',
    customer_gstin = '',
    items = [],
    discount = 0,
    old_gold_items = [],
    advance_order_no = '',
    advance_adjusted = 0,
    pay_cash = 0,
    pay_upi = 0,
    pay_card = 0,
    pay_old_gold = 0,
    pay_credit = 0,
    estimate_id = null
  } = req.body || {};

  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Cart is empty. Scan or add at least one item.' });
  }

  try {
    const result = await db.tx(async t => {
      const bill_no = await nextEstimateBillNo(t);
      let subtotal = 0;

      for (const it of items) {
        subtotal += Number(it.line_total) || 0;
        if (!it.stock_item_id) continue;

        // FOR UPDATE: lock the stock row so two counters can't sell the same piece
        const stock = await t.one(`SELECT * FROM stock_items WHERE id = ? FOR UPDATE`, [it.stock_item_id]);
        if (!stock) throw new BillError(`Stock item ${it.item_code} no longer exists`);
        if (stock.retired_at) throw new BillError(`Item ${stock.item_code} is retired and cannot be billed`);

        if (stock.stock_type === 'RETAIL') {
          if (stock.status === 'SOLD') throw new BillError(`Item ${stock.item_code} is already SOLD`);
          await t.run(`UPDATE stock_items SET status = 'SOLD', sold_at = now() WHERE id = ?`, [stock.id]);
        } else {
          // BULK lot: take off the pieces and the weight actually sold. The lot closes as SOLD only
          // when both pieces and weight reach 0; if one runs out before the other, it stays open
          // with a note so someone checks it, instead of the leftover silently disappearing.
          const deductQty = parseInt(it.quantity, 10) || 1;
          const deductGross = Number(parseFloat(it.gross_wt) || 0);
          const deductNet = Number(parseFloat(it.net_wt) || 0);
          if (stock.status === 'SOLD') throw new BillError(`Lot ${stock.item_code} is already SOLD`);
          if (deductQty < 1) throw new BillError(`${stock.item_code}: quantity must be at least 1`);
          if (deductQty > stock.quantity) {
            throw new BillError(`${stock.item_code}: only ${stock.quantity} piece(s) left in this lot, cannot sell ${deductQty}`);
          }
          if (deductGross < 0 || deductNet < 0) throw new BillError(`${stock.item_code}: weight can't be negative`);
          if (deductGross > Number(stock.gross_wt) + 0.0005 || deductNet > Number(stock.net_wt) + 0.0005) {
            throw new BillError(`${stock.item_code}: only ${Number(stock.net_wt).toFixed(3)} g left in this lot`);
          }
          const remQty = stock.quantity - deductQty;
          const remGross = Math.max(0, Number((stock.gross_wt - deductGross).toFixed(3)));
          const remNet = Math.max(0, Number((stock.net_wt - deductNet).toFixed(3)));
          const remStone = Math.max(0, Number((remGross - remNet).toFixed(3)));
          // A fixed-price lot kept without weight has nothing to run out of.
          const hadWeight = Number(stock.gross_wt) > 0 || Number(stock.net_wt) > 0;
          const noWeight = remGross <= 0.001 && remNet <= 0.001;
          let newStatus = stock.status;
          let note = stock.lot_check || '';
          if (remQty <= 0 && (noWeight || !hadWeight)) {
            newStatus = 'SOLD';
          } else if (remQty <= 0) {
            note = `All pieces sold but ${remNet.toFixed(3)} g is left (bill ${bill_no}). Check the lot.`;
          } else if (noWeight && hadWeight) {
            note = `${remQty} piece(s) left but no weight (bill ${bill_no}). Check the lot.`;
          }
          await t.run(
            `UPDATE stock_items
                SET quantity = ?, gross_wt = ?, stone_wt = ?, net_wt = ?, status = ?, lot_check = ?,
                    sold_at = CASE WHEN ? = 'SOLD' THEN now() ELSE sold_at END
              WHERE id = ?`,
            [remQty, remGross, remStone, remNet, newStatus, note, newStatus, stock.id]
          );
        }
      }

      subtotal = Number(subtotal.toFixed(2));
      const disc = Number(parseFloat(discount) || 0);
      const taxable_amount = Math.max(0, Number((subtotal - disc).toFixed(2)));
      const cgst_amount = 0;
      const sgst_amount = 0;
      const total_amount = taxable_amount;

      let old_gold_amount = 0;
      for (const og of old_gold_items) old_gold_amount += Number(og.exchange_value) || 0;
      old_gold_amount = Number(old_gold_amount.toFixed(2));

      const advAdj = Number(parseFloat(advance_adjusted) || 0);
      const net_payable = Math.max(0, Number((total_amount - old_gold_amount - advAdj).toFixed(2)));

      const pCash = Number(parseFloat(pay_cash) || 0);
      const pUpi = Number(parseFloat(pay_upi) || 0);
      const pCard = Number(parseFloat(pay_card) || 0);
      const pOldGold = Number(parseFloat(pay_old_gold) || old_gold_amount);
      const pCredit = Number(parseFloat(pay_credit) || 0);
      const paid_total = Number((pCash + pUpi + pCard).toFixed(2));
      const credit_balance = Math.max(0, Number((net_payable - paid_total).toFixed(2)));

      const bill = await t.one(
        `INSERT INTO bills (
           bill_no, customer_name, customer_phone, customer_gstin,
           subtotal, discount, taxable_amount, cgst_amount, sgst_amount, total_amount,
           old_gold_amount, advance_adjusted, advance_order_no, net_payable,
           pay_cash, pay_upi, pay_card, pay_old_gold, pay_credit, paid_total, credit_balance, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        [
          bill_no,
          String(customer_name || 'Walk-in Customer').trim(),
          String(customer_phone || '').trim(),
          String(customer_gstin || '').trim(),
          subtotal, disc, taxable_amount, cgst_amount, sgst_amount, total_amount,
          old_gold_amount, advAdj, String(advance_order_no || '').trim(), net_payable,
          pCash, pUpi, pCard, pOldGold, pCredit || credit_balance, paid_total, credit_balance,
          req.user.username
        ]
      );

      for (const it of items) {
        await t.run(
          `INSERT INTO bill_items (
             bill_id, stock_item_id, item_code, item_name, metal_type, category,
             gross_wt, stone_wt, net_wt, quantity, rate_per_gram, va_percent, making_charge, huid, line_total, purity
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bill.id,
            it.stock_item_id || null,
            it.item_code || 'CUSTOM',
            it.item_name || 'Item',
            it.metal_type || 'Gold 916',
            it.category || 'Jewellery',
            Number(it.gross_wt) || 0,
            Number(it.stone_wt) || 0,
            Number(it.net_wt) || 0,
            Math.max(1, parseInt(it.quantity, 10) || 1),
            Number(it.rate_per_gram) || 0,
            Number(it.va_percent) || 0,
            Number(it.making_charge) || 0,
            it.huid || '',
            Number(it.line_total) || 0,
            String(it.purity ?? '').trim()
          ]
        );
      }

      // Old gold / silver exchange goes into the melting ledger
      for (const og of old_gold_items) {
        await t.run(
          `INSERT INTO old_gold_ledger (
             bill_no, customer_name, metal_type, description,
             gross_wt, stone_dust_wt, net_wt, melting_percent, pure_wt, rate_per_gram, exchange_value, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_BOX')`,
          [
            bill_no,
            String(customer_name || 'Walk-in Customer').trim(),
            og.metal_type || 'Gold',
            og.description || 'Old Gold Exchange',
            Number(og.gross_wt) || 0,
            Number(og.stone_dust_wt) || 0,
            Number(og.net_wt) || 0,
            Number(og.melting_percent) || 0,
            Number(og.pure_wt) || 0,
            Number(og.rate_per_gram) || 0,
            Number(og.exchange_value) || 0
          ]
        );
      }

      if (advance_order_no) {
        await t.run(
          `UPDATE customer_orders SET status = 'ADJUSTED', adjusted_bill_no = ?
            WHERE order_no = ? AND status IN ('PENDING', 'READY')`,
          [bill_no, advance_order_no]
        );
      }

      if (estimate_id) {
        await t.run(`UPDATE estimates SET status = 'CONVERTED', converted_bill_no = ? WHERE id = ?`, [bill_no, estimate_id]);
      }

      if (pCash > 0) {
        await t.run(
          `INSERT INTO cash_book (entry_type, category, description, amount, ref_no, created_by)
           VALUES ('RECEIPT', 'Estimate Bill Cash', ?, ?, ?, ?)`,
          [`Estimate Bill ${bill_no} - ${customer_name}`, pCash, bill_no, req.user.username]
        );
      }

      const savedItems = await t.all(`SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id`, [bill.id]);
      const savedOldGold = await t.all(`SELECT * FROM old_gold_ledger WHERE bill_no = ?`, [bill_no]);
      return { ...bill, items: savedItems, oldGold: savedOldGold };
    });

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof BillError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

module.exports = router;
