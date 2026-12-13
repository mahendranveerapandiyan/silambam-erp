'use server';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj, todayISO, addDays } from '@/lib/util';
import { assertFinanceOpen } from '@/lib/financeLock';
import { readBill, saveBill } from '@/lib/attachments';
import { takeCode, codeRule } from '@/lib/structureCodes';
import { createPurchaseReturn, deletePurchaseReturn } from '@/lib/purchaseReturns';

export async function saveTxn(fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, '/finance'), async () => {
    const o = formObj(fd);
    if (o._delete) {
      let back = 0;
      await sql.begin(async (tx) => {
        const [f] = await tx`select * from finance_txn where id = ${o._delete} and enterprise_id = ${u.enterpriseId} for update`;
        if (!f) throw new Error('Entry not found');
        await assertFinanceOpen(u, f.txn_date);
        const [ret] = await tx`select return_number from purchase_return where purchase_txn_id = ${f.id} or refund_txn_id = ${f.id} limit 1`;
        if (ret) throw new Error(f.category_code === 'PURCHASE_RETURN' ? `This refund belongs to purchase return ${ret.return_number} – delete the return in Finance › Purchase Returns instead.` : `Items of this purchase were returned (${ret.return_number}) – delete the return first.`);
        // an inventory purchase takes its stock back out – only while that stock is still there
        const recs = await tx`select t.id, t.item_id, t.business_unit_id, t.quantity, i.name from stock_txn t join item i on i.id = t.item_id where t.finance_txn_id = ${f.id} and t.txn_type_code = 'RECEIPT'`;
        for (const r of recs) {
          const [st] = await tx`select coalesce(sum(quantity), 0) q from stock_txn where item_id = ${r.item_id} and business_unit_id = ${r.business_unit_id}`;
          if (Number(st.q) - Number(r.quantity) < 0) throw new Error(`${r.name}: ${Number(r.quantity)} were bought but only ${Number(st.q)} are left in stock – the purchase cannot be deleted. Record a stock adjustment instead.`);
        }
        if (recs.length) await tx`delete from stock_txn where id in ${tx(recs.map((r) => r.id))}`;
        back = recs.length;
        await tx`delete from finance_txn where id = ${f.id}`;
      });
      return { msg: back ? `The purchase has been deleted and its ${back} stock line(s) taken back out.` : 'The entry has been deleted.' };
    }
    if (o.category === 'EXPENSE:INVENTORY_PURCHASE') throw new Error('Record inventory purchases with Finance › Inventory Purchase, so the items go into stock.');
    if (o.category) [o.txn_kind, o.category_code] = o.category.split(':');
    if (!o.txn_kind || !o.category_code || !o.amount) throw new Error('Type, category and amount are required');
    const date = o.txn_date ?? todayISO();
    if (date > todayISO()) throw new Error('The date cannot be in the future');
    await assertFinanceOpen(u, date);
    const amount = Number(o.amount);
    if (!(amount > 0)) throw new Error('The amount must be more than 0');
    await enforceRequired(u.enterpriseId, 'FINANCE_ENTRY', fd);
    const bill = await readBill(fd.get('bill'));
    const attributes = await parseAttributes(u.enterpriseId, 'FINANCE_ENTRY', fd);
    const entry = { attributes: attributes as any, enterprise_id: u.enterpriseId, business_unit_id: o.business_unit_id ?? null, txn_date: date, txn_kind: o.txn_kind, category_code: o.category_code, amount,
      payment_mode_code: o.payment_mode_code, description: o.description ?? null, reference: o.reference ?? null, created_by: u.username };
    if (o.txn_kind === 'EXPENSE') {
      // Approval Rules › Expense: bigger expenses wait for approval before they count
      const { submitRequest } = await import('@/lib/approvals');
      const [cat] = await sql`select meaning from lookup_value where lookup_type = 'EXPENSE_CATEGORY' and lookup_code = ${o.category_code}`;
      let pending = false;
      await sql.begin(async (tx) => {
        const sub = await submitRequest(tx, u, {
          process: 'EXPENSE', title: `Expense ₹${amount} – ${cat?.meaning ?? o.category_code}`, summary: `${o.description ?? ''}${o.reference ? ` · ref ${o.reference}` : ''} · ${date}`,
          refTable: 'finance_txn', payload: { entry, bill: bill ? { mime: bill.mime, name: bill.name, b64: bill.data.toString('base64') } : null },
          facts: { AMOUNT: amount, EXPENSE_CATEGORY: o.category_code, BUSINESS_UNIT: o.business_unit_id },
        });
        if (!sub) { const [t] = await tx`insert into finance_txn ${tx(entry)} returning id`; await saveBill(tx, u.enterpriseId, u.username, bill, { financeTxnId: String(t.id) }); }
        else pending = sub.status === 'PENDING';
      });
      return { msg: pending ? `The expense of ₹${amount} has been sent for approval – it counts in Finance once approved.` : 'The expense entry has been recorded.' };
    }
    await sql.begin(async (tx) => {
      const [t] = await tx`insert into finance_txn ${tx(entry)} returning id`;
      await saveBill(tx, u.enterpriseId, u.username, bill, { financeTxnId: String(t.id) });
    });
    return { msg: 'The income entry has been recorded.' };
  });
}

/** Inventory purchase: an expense in Finance whose lines go straight into stock; new items are created on the way. */
export async function savePurchase(fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, '/finance/purchase'), async () => {
    const o = formObj(fd);
    const date = o.txn_date ?? todayISO();
    if (date > todayISO()) throw new Error('The purchase date cannot be in the future');
    if (!o.business_unit_id) throw new Error('Choose the business unit that receives the stock');
    await enforceRequired(u.enterpriseId, 'PURCHASE', fd);
    const attributes = await parseAttributes(u.enterpriseId, 'PURCHASE', fd);
    const credit = o.payment_status === 'CREDIT';
    if (!credit && !o.payment_mode_code) throw new Error('Choose how the purchase was paid');
    await assertFinanceOpen(u, date);
    const bill = await readBill(fd.get('bill'));
    const [bu] = await sql`select 1 from business_unit where id = ${o.business_unit_id} and enterprise_id = ${u.enterpriseId}`;
    if (!bu) throw new Error('Business unit not found');
    const [sup] = o.supplier_id ? await sql`select id, name, active_flag from customer where id = ${o.supplier_id} and enterprise_id = ${u.enterpriseId} and is_supplier = 'Y'` : [];
    if (o.supplier_id && (!sup || sup.active_flag !== 'Y')) throw new Error('Choose an active supplier');
    o.supplier_name = sup?.name ?? null;
    if (credit && !sup) throw new Error('A purchase on credit needs a supplier – choose one (or tick “Also a supplier” on a customer in Finance › Customers & Suppliers)');
    // the bill / invoice date; on credit the due date is that date + the supplier's credit days
    const billDate = o.bill_date || date;
    if (billDate > todayISO()) throw new Error('The bill date cannot be in the future');
    let due: string | null = null;
    if (credit) {
      const [sd] = await sql`select payment_terms_code, credit_days from customer where id = ${sup.id}`;
      const { dueDate } = await import('@/lib/paymentTerms');
      due = dueDate(billDate, sd?.payment_terms_code, sd?.credit_days);
    }
    const g = (k: string) => fd.getAll(k).map(String);
    const [items, qtys, costs, names, cats, sales, prices, gsts] = [g('p_item'), g('p_qty'), g('p_cost'), g('p_new_name'), g('p_new_cat'), g('p_new_sale'), g('p_new_price'), g('p_gst')];
    const hsns = g('p_hsn');
    const lines = items.map((item, i) => ({ item, qty: Number(qtys[i]), cost: Number(costs[i]), gst: Number(gsts[i] || 0), hsn: (hsns[i] ?? '').trim() || null, svc: null as string | null, svcDesc: null as string | null, name: names[i]?.trim(), cat: cats[i], sale: sales[i] === 'N' ? 'N' : 'Y', price: Number(prices[i] || 0) })).filter((l) => l.item);
    // typed service / charge lines (delivery, packing, labour …): no stock
    const [sd, ss, sq, sa, sg] = [g('s_desc'), g('s_sac'), g('s_qty'), g('s_amount'), g('s_gst')];
    for (const [i, d] of sd.entries()) {
      const desc = d.trim();
      if (!desc && !Number(sa[i])) continue;
      if (!desc) throw new Error('Every service / charge needs a description');
      lines.push({ item: 'SERVICE', qty: Number(sq[i] || 1), cost: Number(sa[i] || 0), gst: Number(sg[i] || 0), hsn: (ss[i] ?? '').trim() || null, svc: 'SERVICE', svcDesc: desc,
        name: '', cat: '', sale: 'Y', price: 0 });
    }
    if (!lines.length) throw new Error('Add at least one item or service');
    for (const l of lines) {
      if (!(l.qty > 0) || !Number.isInteger(l.qty)) throw new Error('Every line needs a whole quantity of 1 or more');
      if (!(l.cost >= 0)) throw new Error('Unit cost cannot be negative');
      if (l.item === 'NEW' && (!l.name || !l.cat)) throw new Error('A new item needs a name and a category');
      if (![0, 5, 12, 18, 28].includes(l.gst)) throw new Error('GST rate must be 0, 5, 12, 18 or 28%');
      if (l.hsn && !/^[0-9]{4}([0-9]{2}){0,2}$/.test(l.hsn)) throw new Error(`HSN / SAC code ${l.hsn} should be 4, 6 or 8 digits`);
    }
    // GST: per line on the cost before GST; the bill total includes it
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const taxable = r2(lines.reduce((t, l) => t + l.qty * l.cost, 0));
    const gstAmt = r2(lines.reduce((t, l) => t + r2(l.qty * l.cost * l.gst / 100), 0));
    const igst = o.gst_type === 'IGST';
    const cgst = igst ? 0 : r2(gstAmt / 2), sgst = igst ? 0 : r2(gstAmt - cgst);
    const total = r2(taxable + gstAmt);
    if (!(total > 0)) throw new Error('The purchase total must be more than 0');
    const auto = (await codeRule(u.enterpriseId, 'items'))?.method_code === 'AUTO';
    const created: string[] = [];
    const goods = lines.filter((l) => !l.svc), services = lines.filter((l) => l.svc);
    await sql.begin(async (tx) => {
      const desc: string[] = [];
      const ids: { id: string; l: (typeof lines)[number] }[] = [];
      for (const l of goods) {
        let id = l.item;
        if (l.item === 'NEW') {
          const code = auto ? (await takeCode(tx, u.enterpriseId, 'items'))! : `P${Date.now().toString(36).toUpperCase()}${created.length}`;
          const [it] = await tx`insert into item ${tx({ enterprise_id: u.enterpriseId, code, name: l.name!, category_code: l.cat, uom_code: 'EA', unit_price: l.price, reorder_level: 0, for_sale_flag: l.sale, hsn_code: l.hsn, created_by: u.username })} returning id`;
          id = String(it.id); created.push(`${l.name} (${code})`);
        } else {
          const [it] = await tx`select id from item where id = ${l.item} and enterprise_id = ${u.enterpriseId}`;
          if (!it) throw new Error('Item not found – refresh the page');
          if (l.hsn) await tx`update item set hsn_code = ${l.hsn} where id = ${l.item} and hsn_code is null`; // the item remembers its HSN
        }
        const [it] = await tx`select name, size_label from item where id = ${id}`;
        desc.push(`${it.name}${it.size_label ? ` ${it.size_label}` : ''} × ${l.qty}`);
        ids.push({ id, l });
      }
      for (const l of services) desc.push(`${l.svcDesc}${l.qty > 1 ? ` × ${l.qty}` : ''}`);
      const [f] = await tx`insert into finance_txn ${tx({ attributes: attributes as any, enterprise_id: u.enterpriseId, business_unit_id: o.business_unit_id, txn_date: date, txn_kind: 'EXPENSE', category_code: 'INVENTORY_PURCHASE',
        amount: total, payment_mode_code: credit ? null : o.payment_mode_code, payment_status: credit ? 'CREDIT' : 'PAID', due_date: due, bill_date: billDate,
        taxable_amount: taxable, gst_type: gstAmt > 0 ? (igst ? 'IGST' : 'CGST_SGST') : null, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst ? gstAmt : 0,
        description: `${desc.join(', ')}${o.description ? ` – ${o.description}` : ''}`, reference: o.reference ?? null, supplier_name: o.supplier_name ?? null, supplier_id: sup?.id ?? null, created_by: u.username })} returning id`;
      await saveBill(tx, u.enterpriseId, u.username, bill, { financeTxnId: String(f.id) });
      for (const { id, l } of ids)
        await tx`insert into stock_txn ${tx({ item_id: id, business_unit_id: o.business_unit_id, txn_date: date, txn_type_code: 'RECEIPT', quantity: l.qty,
          unit_price: r2(l.cost * (1 + l.gst / 100)), base_cost: l.cost, gst_rate: l.gst, hsn_code: l.hsn, gst_amount: r2(l.qty * l.cost * l.gst / 100),
          reference: o.reference ?? 'Purchase', remarks: o.supplier_name ? `Purchased from ${o.supplier_name}` : 'Purchase', finance_txn_id: f.id, created_by: u.username })}`;
      for (const [i, l] of services.entries())
        await tx`insert into purchase_charge_line ${tx({ finance_txn_id: f.id, charge_code: 'SERVICE', description: l.svcDesc, sac_code: l.hsn, quantity: l.qty, unit_amount: l.cost,
          gst_rate: l.gst, gst_amount: r2(l.qty * l.cost * l.gst / 100), seq: i + 1 })}`;
    });
    return { msg: `Purchase of ₹${total}${gstAmt > 0 ? ` (₹${taxable} + GST ₹${gstAmt})` : ''} recorded as an expense${credit ? ` on credit (due ${due})` : ''}${goods.length ? ` and ${goods.reduce((t, l) => t + l.qty, 0)} item(s) added to stock` : ''}${services.length ? ` (incl. ${services.length} service / charge line(s), not stock)` : ''}.${created.length ? ` New item(s) in Inventory: ${created.join(', ')}.` : ''}` };
  });
}

export async function savePurchaseReturn(purchaseId: string, fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, `/finance/purchase-returns?purchase=${purchaseId}`), async () => {
    const o = formObj(fd);
    const lines = fd.getAll('r_item').map(String).map((itemId, i) => ({ itemId, qty: Number(fd.getAll('r_qty')[i] || 0), cost: Number(fd.getAll('r_cost')[i] || 0) }));
    const r = await createPurchaseReturn(u, { purchaseId, date: o.return_date ?? todayISO(), reason: o.reason_code ?? '', remarks: o.remarks, settlement: o.settlement_code === 'CREDIT' ? 'CREDIT' : 'REFUND', paymentMode: o.payment_mode_code, lines });
    return { to: '/finance/purchase-returns', msg: `Purchase return ${r.number} of ₹${r.amount} recorded – the items are out of stock${r.settlement === 'REFUND' ? ' and the refund is income in Finance' : ` and ₹${r.amount} is credit with ${r.supplier ?? 'the supplier'}`}.` };
  });
}

export async function removePurchaseReturn(id: string, fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, '/finance/purchase-returns'), async () => {
    const n = await deletePurchaseReturn(u, id);
    return { msg: `Purchase return ${n} has been deleted – its items are back in stock.` };
  });
}

// ------------------------------------------------------------ supplier payments (payables)
export async function paySupplier(fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  const o = formObj(fd);
  await act(backOf(fd, `/finance/payables?supplier=${o.supplier_id ?? ''}`), async () => {
    const date = o.payment_date ?? todayISO();
    if (date > todayISO()) throw new Error('The payment date cannot be in the future');
    await assertFinanceOpen(u, date);
    const amount = Number(o.amount);
    if (!(amount > 0)) throw new Error('Enter the amount paid');
    if (!o.payment_mode_code) throw new Error('Choose how the supplier was paid');
    const [sup] = await sql`select id, name from customer where id = ${o.supplier_id} and enterprise_id = ${u.enterpriseId} and is_supplier = 'Y'`;
    if (!sup) throw new Error('Choose the supplier');
    const { supplierLedger } = await import('@/lib/payables');
    const led = await supplierLedger(sql, String(sup.id));
    if (amount > led.outstanding + 0.001) throw new Error(`Only ${led.outstanding.toFixed(2)} is owed to ${sup.name}${led.creditAvailable ? ` (they owe you ${led.creditAvailable.toFixed(2)} in credit)` : ''}.`);
    const bill = await readBill(fd.get('bill'));
    await sql.begin(async (tx) => {
      const [p] = await tx`insert into supplier_payment ${tx({ enterprise_id: u.enterpriseId, supplier_id: sup.id, business_unit_id: o.business_unit_id ?? null, payment_date: date, amount,
        payment_mode_code: o.payment_mode_code, reference: o.reference ?? null, remarks: o.remarks ?? null, created_by: u.username })} returning id`;
      await saveBill(tx, u.enterpriseId, u.username, bill, { supplierPaymentId: String(p.id) });
    });
    return { msg: `Payment of ₹${amount} to ${sup.name} recorded. ${led.outstanding - amount > 0.001 ? `₹${(led.outstanding - amount).toFixed(2)} is still owed.` : 'Nothing more is owed.'}` };
  });
}

export async function deleteSupplierPayment(id: string, fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, '/finance/payables'), async () => {
    const [p] = await sql`select * from supplier_payment where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!p) throw new Error('Payment not found');
    await assertFinanceOpen(u, p.payment_date);
    await sql`delete from supplier_payment where id = ${id}`;
    return { msg: 'The supplier payment has been deleted – the bills it paid are open again.' };
  });
}

/** Finance › Month lock: nothing on or before the end of the chosen month can change (administrators excepted). */
export async function setFinanceLock(fd: FormData) {
  const u = await requirePriv('CD_FINANCE_LOCK_PRV', 'WRITE');
  await act(backOf(fd, '/finance'), async () => {
    const o = formObj(fd);
    if (o.unlock) { await sql`update enterprise set finance_locked_until = null where id = ${u.enterpriseId}`; return { msg: 'The finance lock has been removed.' }; }
    if (!o.lock_month || !/^\d{4}-\d{2}$/.test(o.lock_month)) throw new Error('Choose the month to lock');
    const { monthEndISO } = await import('@/lib/util');
    const until = monthEndISO(`${o.lock_month}-01`);
    if (until > todayISO()) throw new Error('Only finished months can be locked');
    await sql`update enterprise set finance_locked_until = ${until} where id = ${u.enterpriseId}`;
    return { msg: `Finance is locked up to ${until}.` };
  });
}

/** Old / opening stock: items already in the store added to stock – no bill, supplier, GST or Finance entry. */
export async function saveOldStock(fd: FormData) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  await act(backOf(fd, '/finance/purchase?mode=old'), async () => {
    const o = formObj(fd);
    const date = o.txn_date ?? todayISO();
    if (date > todayISO()) throw new Error('The date cannot be in the future');
    if (!o.business_unit_id) throw new Error('Choose the business unit that holds the stock');
    const [bu] = await sql`select 1 from business_unit where id = ${o.business_unit_id} and enterprise_id = ${u.enterpriseId}`;
    if (!bu) throw new Error('Business unit not found');
    const g = (k: string) => fd.getAll(k).map(String);
    const [items, qtys, costs, names, cats, sales, prices, hsns] = [g('p_item'), g('p_qty'), g('p_cost'), g('p_new_name'), g('p_new_cat'), g('p_new_sale'), g('p_new_price'), g('p_hsn')];
    const lines = items.map((item, i) => ({ item, qty: Number(qtys[i]), value: costs[i] === '' || costs[i] === undefined ? null : Number(costs[i]), name: names[i]?.trim(), cat: cats[i],
      sale: sales[i] === 'N' ? 'N' : 'Y', price: Number(prices[i] || 0), hsn: (hsns[i] ?? '').trim() || null })).filter((l) => l.item);
    if (!lines.length) throw new Error('Add at least one item');
    for (const l of lines) {
      if (!(l.qty > 0) || !Number.isInteger(l.qty)) throw new Error('Every line needs a whole quantity of 1 or more');
      if (l.value !== null && !(l.value >= 0)) throw new Error('Value per unit cannot be negative');
      if (l.item === 'NEW' && (!l.name || !l.cat)) throw new Error('A new item needs a name and a category');
      if (l.hsn && !/^[0-9]{4}([0-9]{2}){0,2}$/.test(l.hsn)) throw new Error(`HSN / SAC code ${l.hsn} should be 4, 6 or 8 digits`);
    }
    const auto = (await codeRule(u.enterpriseId, 'items'))?.method_code === 'AUTO';
    const created: string[] = [];
    await sql.begin(async (tx) => {
      for (const l of lines) {
        let id = l.item;
        if (l.item === 'NEW') {
          const code = auto ? (await takeCode(tx, u.enterpriseId, 'items'))! : `O${Date.now().toString(36).toUpperCase()}${created.length}`;
          const [it] = await tx`insert into item ${tx({ enterprise_id: u.enterpriseId, code, name: l.name!, category_code: l.cat, uom_code: 'EA', unit_price: l.price, reorder_level: 0, for_sale_flag: l.sale, hsn_code: l.hsn, created_by: u.username })} returning id`;
          id = String(it.id); created.push(`${l.name} (${code})`);
        } else {
          const [it] = await tx`select id from item where id = ${l.item} and enterprise_id = ${u.enterpriseId}`;
          if (!it) throw new Error('Item not found – refresh the page');
          if (l.hsn) await tx`update item set hsn_code = ${l.hsn} where id = ${l.item} and hsn_code is null`;
        }
        await tx`insert into stock_txn ${tx({ item_id: id, business_unit_id: o.business_unit_id, txn_date: date, txn_type_code: 'OPENING', quantity: l.qty, unit_price: l.value && l.value > 0 ? l.value : null,
          hsn_code: l.hsn, reference: 'Old stock', remarks: o.description ?? 'Old stock addition', created_by: u.username })}`;
      }
    });
    return { msg: `${lines.reduce((t, l) => t + l.qty, 0)} item(s) added to stock as old stock (no purchase recorded).${created.length ? ` New item(s) in Inventory: ${created.join(', ')}.` : ''}` };
  });
}
