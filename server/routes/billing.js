const express = require('express');
const { db } = require('../db');

const router = express.Router();

function nextNumber(table, col, prefix) {
  const year = new Date().getFullYear();
  const likePattern = `${prefix}-${year}-%`;
  const rows = db.prepare(`SELECT ${col} as val FROM ${table} WHERE ${col} LIKE ?`).all(likePattern);
  let max = 0;
  const rx = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  for (const r of rows) {
    const m = String(r.val).match(rx);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${year}-${String(max + 1).padStart(3, '0')}`;
}

function nextEstimateBillNo() {
  const rows = db.prepare(`SELECT bill_no FROM bills WHERE bill_no LIKE 'EST-%'`).all();
  let max = 0;
  const rx = /^EST-(\d+)$/;
  for (const r of rows) {
    const m = String(r.bill_no).match(rx);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `EST-${String(max + 1).padStart(4, '0')}`;
}

// --- ESTIMATES (80mm slip without deducting stock) ---
router.get('/estimates', (req, res) => {
  const { status = 'ALL' } = req.query;
  const where = status !== 'ALL' ? `WHERE status = ?` : '';
  const rows = status !== 'ALL'
    ? db.prepare(`SELECT * FROM estimates ${where} ORDER BY id DESC LIMIT 100`).all(status)
    : db.prepare(`SELECT * FROM estimates ORDER BY id DESC LIMIT 100`).all();
  res.json(rows.map(r => ({ ...r, items: JSON.parse(r.items_json || '[]') })));
});

router.post('/estimates', (req, res) => {
  const { customer_name = 'Walk-in Customer', customer_phone = '', items = [], subtotal = 0, old_gold_total = 0, net_total = 0 } = req.body;
  if (!items.length) return res.status(400).json({ error: 'Add at least one item to generate an Estimate Slip' });

  const estimate_no = nextNumber('estimates', 'estimate_no', 'EST');
  const info = db.prepare(`
    INSERT INTO estimates (estimate_no, customer_name, customer_phone, items_json, subtotal, old_gold_total, net_total, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN')
  `).run(
    estimate_no,
    String(customer_name || 'Walk-in Customer').trim(),
    String(customer_phone || '').trim(),
    JSON.stringify(items),
    Number(subtotal) || 0,
    Number(old_gold_total) || 0,
    Number(net_total) || 0
  );
  const created = db.prepare(`SELECT * FROM estimates WHERE id = ?`).get(info.lastInsertRowid);
  res.status(201).json({ ...created, items: JSON.parse(created.items_json) });
});

router.patch('/estimates/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body;
  db.prepare(`UPDATE estimates SET status = ? WHERE id = ?`).run(status, id);
  res.json({ ok: true });
});

// --- CUSTOMER ORDERS / ADVANCE BOOKING ---
router.get('/orders', (req, res) => {
  const { status = 'ALL', search = '' } = req.query;
  const where = [];
  const params = [];
  if (status !== 'ALL') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (search.trim()) {
    const q = `%${search.trim()}%`;
    where.push(`(order_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)`);
    params.push(q, q, q);
  }
  const sql = `SELECT * FROM customer_orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`;
  res.json(db.prepare(sql).all(...params));
});

router.post('/orders', (req, res) => {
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
  } = req.body;

  if (!customer_name || !customer_phone || !item_description) {
    return res.status(400).json({ error: 'Customer Name, Phone, and Item Description are required' });
  }

  const order_no = nextNumber('customer_orders', 'order_no', 'ORD');
  const advAmt = Number(parseFloat(advance_amount) || 0);

  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO customer_orders (
        order_no, customer_name, customer_phone, metal_type, item_description,
        estimated_wt, advance_amount, payment_mode, is_rate_locked, locked_rate, delivery_date, status, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
    `).run(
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
      delivery_date,
      String(notes || '').trim()
    );

    if (advAmt > 0 && payment_mode === 'CASH') {
      db.prepare(`
        INSERT INTO cash_book (entry_type, category, description, amount, ref_no)
        VALUES ('RECEIPT', 'Customer Advance', ?, ?, ?)
      `).run(`Advance from ${customer_name} (${order_no})`, advAmt, order_no);
    }

    return db.prepare(`SELECT * FROM customer_orders WHERE id = ?`).get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

router.patch('/orders/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = db.prepare(`SELECT * FROM customer_orders WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Order not found' });
  db.prepare(`UPDATE customer_orders SET status = ?, notes = ? WHERE id = ?`).run(
    req.body.status ?? existing.status,
    req.body.notes ?? existing.notes,
    id
  );
  res.json(db.prepare(`SELECT * FROM customer_orders WHERE id = ?`).get(id));
});

// --- ESTIMATE BILLS (Primary & Sole Billing Workflow with Auto Stock Deduction) ---
router.get('/bills', (req, res) => {
  const { search = '', from = '', to = '' } = req.query;
  const where = [];
  const params = [];
  if (search.trim()) {
    const q = `%${search.trim()}%`;
    where.push(`(bill_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)`);
    params.push(q, q, q);
  }
  if (from) {
    where.push(`date(created_at) >= date(?)`);
    params.push(from);
  }
  if (to) {
    where.push(`date(created_at) <= date(?)`);
    params.push(to);
  }
  const sql = `SELECT * FROM bills ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`;
  const bills = db.prepare(sql).all(...params);
  const getItems = db.prepare(`SELECT * FROM bill_items WHERE bill_id = ?`);
  res.json(bills.map(b => ({ ...b, items: getItems.all(b.id) })));
});

router.get('/bills/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const bill = db.prepare(`SELECT * FROM bills WHERE id = ?`).get(id);
  if (!bill) return res.status(404).json({ error: 'Bill not found' });
  const items = db.prepare(`SELECT * FROM bill_items WHERE bill_id = ?`).all(id);
  const oldGold = db.prepare(`SELECT * FROM old_gold_ledger WHERE bill_no = ?`).all(bill.bill_no);
  res.json({ ...bill, items, oldGold });
});

router.post('/bills', (req, res) => {
  try {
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
    } = req.body;

    if (!items.length) {
      return res.status(400).json({ error: 'Cart is empty. Scan or add at least one item.' });
    }

    const bill_no = nextEstimateBillNo();

    const result = db.transaction(() => {
      let subtotal = 0;
      for (const it of items) {
        subtotal += Number(it.line_total) || 0;

        if (it.stock_item_id) {
          const stock = db.prepare(`SELECT * FROM stock_items WHERE id = ?`).get(it.stock_item_id);
          if (!stock) throw new Error(`Stock item ${it.item_code} no longer exists`);
          if (stock.stock_type === 'RETAIL') {
            if (stock.status === 'SOLD') {
              throw new Error(`Item ${stock.item_code} is already SOLD`);
            }
            db.prepare(`UPDATE stock_items SET status = 'SOLD', sold_at = datetime('now', 'localtime') WHERE id = ?`).run(stock.id);
          } else {
            // BULK stock deduction
            const deductQty = Math.max(1, parseInt(it.quantity, 10) || 1);
            const deductGross = Number(parseFloat(it.gross_wt) || 0);
            const deductNet = Number(parseFloat(it.net_wt) || 0);
            const remQty = Math.max(0, stock.quantity - deductQty);
            const remGross = Math.max(0, Number((stock.gross_wt - deductGross).toFixed(3)));
            const remNet = Math.max(0, Number((stock.net_wt - deductNet).toFixed(3)));
            const newStatus = remNet <= 0.001 || remQty <= 0 ? 'SOLD' : 'AVAILABLE';
            db.prepare(`
              UPDATE stock_items
              SET quantity = ?, gross_wt = ?, net_wt = ?, status = ?,
                  sold_at = CASE WHEN ? = 'SOLD' THEN datetime('now', 'localtime') ELSE sold_at END
              WHERE id = ?
            `).run(remQty, remGross, remNet, newStatus, newStatus, stock.id);
          }
        }
      }

      subtotal = Number(subtotal.toFixed(2));
      const disc = Number(parseFloat(discount) || 0);
      const taxable_amount = Math.max(0, Number((subtotal - disc).toFixed(2)));
      const cgst_amount = 0;
      const sgst_amount = 0;
      const total_amount = taxable_amount;

      let old_gold_amount = 0;
      for (const og of old_gold_items) {
        old_gold_amount += Number(og.exchange_value) || 0;
      }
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

      const billInfo = db.prepare(`
        INSERT INTO bills (
          bill_no, customer_name, customer_phone, customer_gstin,
          subtotal, discount, taxable_amount, cgst_amount, sgst_amount, total_amount,
          old_gold_amount, advance_adjusted, advance_order_no, net_payable,
          pay_cash, pay_upi, pay_card, pay_old_gold, pay_credit, paid_total, credit_balance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        bill_no,
        String(customer_name || 'Walk-in Customer').trim(),
        String(customer_phone || '').trim(),
        String(customer_gstin || '').trim(),
        subtotal, disc, taxable_amount, cgst_amount, sgst_amount, total_amount,
        old_gold_amount, advAdj, String(advance_order_no || '').trim(), net_payable,
        pCash, pUpi, pCard, pOldGold, pCredit || credit_balance, paid_total, credit_balance
      );

      const billId = billInfo.lastInsertRowid;

      const insertBillItem = db.prepare(`
        INSERT INTO bill_items (
          bill_id, stock_item_id, item_code, item_name, metal_type, category,
          gross_wt, stone_wt, net_wt, quantity, rate_per_gram, va_percent, making_charge, huid, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const it of items) {
        insertBillItem.run(
          billId,
          it.stock_item_id || null,
          it.item_code || 'CUSTOM',
          it.item_name,
          it.metal_type,
          it.category || 'Jewellery',
          Number(it.gross_wt) || 0,
          Number(it.stone_wt) || 0,
          Number(it.net_wt) || 0,
          Math.max(1, parseInt(it.quantity, 10) || 1),
          Number(it.rate_per_gram) || 0,
          Number(it.va_percent) || 0,
          Number(it.making_charge) || 0,
          it.huid || '',
          Number(it.line_total) || 0
        );
      }

      // Add Old Gold / Silver exchange items to Old Gold Melting Stock ledger
      const insertOldGold = db.prepare(`
        INSERT INTO old_gold_ledger (
          bill_no, customer_name, metal_type, description,
          gross_wt, stone_dust_wt, net_wt, melting_percent, pure_wt, rate_per_gram, exchange_value, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_BOX')
      `);
      for (const og of old_gold_items) {
        insertOldGold.run(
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
        );
      }

      // Adjust Customer Advance Order if linked
      if (advance_order_no) {
        db.prepare(`
          UPDATE customer_orders
          SET status = 'ADJUSTED', adjusted_bill_no = ?
          WHERE order_no = ? AND status IN ('PENDING', 'READY')
        `).run(bill_no, advance_order_no);
      }

      // Mark Estimate as converted if applicable
      if (estimate_id) {
        db.prepare(`
          UPDATE estimates SET status = 'CONVERTED', converted_bill_no = ? WHERE id = ?
        `).run(bill_no, estimate_id);
      }

      // Record Cash receipt in Daily Cash Book
      if (pCash > 0) {
        db.prepare(`
          INSERT INTO cash_book (entry_type, category, description, amount, ref_no)
          VALUES ('RECEIPT', 'Estimate Bill Cash', ?, ?, ?)
        `).run(`Estimate Bill ${bill_no} - ${customer_name}`, pCash, bill_no);
      }

      const savedBill = db.prepare(`SELECT * FROM bills WHERE id = ?`).get(billId);
      const savedItems = db.prepare(`SELECT * FROM bill_items WHERE bill_id = ?`).all(billId);
      const savedOldGold = db.prepare(`SELECT * FROM old_gold_ledger WHERE bill_no = ?`).all(bill_no);
      return { ...savedBill, items: savedItems, oldGold: savedOldGold };
    });

    res.status(201).json(result());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
