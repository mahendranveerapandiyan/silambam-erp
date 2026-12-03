'use server';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj, todayISO } from '@/lib/util';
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
    await sql`insert into finance_txn ${sql({ enterprise_id: u.enterpriseId, business_unit_id: o.business_unit_id, txn_date: o.txn_date ?? todayISO(), txn_kind: o.txn_kind,
      category_code: o.category_code, amount: Number(o.amount), payment_mode_code: o.payment_mode_code, description: o.description, reference: o.reference, created_by: u.username })}`;
    return { msg: `The ${o.txn_kind === 'INCOME' ? 'income' : 'expense'} entry has been recorded.` };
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
    if (!o.payment_mode_code) throw new Error('Choose how the purchase was paid');
    const [bu] = await sql`select 1 from business_unit where id = ${o.business_unit_id} and enterprise_id = ${u.enterpriseId}`;
    if (!bu) throw new Error('Business unit not found');
    const [sup] = o.supplier_id ? await sql`select id, name, active_flag from supplier where id = ${o.supplier_id} and enterprise_id = ${u.enterpriseId}` : [];
    if (o.supplier_id && (!sup || sup.active_flag !== 'Y')) throw new Error('Choose an active supplier');
    o.supplier_name = sup?.name ?? null;
    const g = (k: string) => fd.getAll(k).map(String);
    const [items, qtys, costs, names, cats, sales, prices] = [g('p_item'), g('p_qty'), g('p_cost'), g('p_new_name'), g('p_new_cat'), g('p_new_sale'), g('p_new_price')];
    const lines = items.map((item, i) => ({ item, qty: Number(qtys[i]), cost: Number(costs[i]), name: names[i]?.trim(), cat: cats[i], sale: sales[i] === 'N' ? 'N' : 'Y', price: Number(prices[i] || 0) })).filter((l) => l.item);
    if (!lines.length) throw new Error('Add at least one item');
    for (const l of lines) {
      if (!(l.qty > 0) || !Number.isInteger(l.qty)) throw new Error('Every line needs a whole quantity of 1 or more');
      if (!(l.cost >= 0)) throw new Error('Unit cost cannot be negative');
      if (l.item === 'NEW' && (!l.name || !l.cat)) throw new Error('A new item needs a name and a category');
    }
    const total = Math.round(lines.reduce((t, l) => t + l.qty * l.cost, 0) * 100) / 100;
    if (!(total > 0)) throw new Error('The purchase total must be more than 0');
    const auto = (await codeRule(u.enterpriseId, 'items'))?.method_code === 'AUTO';
    const created: string[] = [];
    await sql.begin(async (tx) => {
      const desc: string[] = [];
      const ids: { id: string; l: (typeof lines)[number] }[] = [];
      for (const l of lines) {
        let id = l.item;
        if (l.item === 'NEW') {
          const code = auto ? (await takeCode(tx, u.enterpriseId, 'items'))! : `P${Date.now().toString(36).toUpperCase()}${created.length}`;
          const [it] = await tx`insert into item ${tx({ enterprise_id: u.enterpriseId, code, name: l.name!, category_code: l.cat, uom_code: 'EA', unit_price: l.price, reorder_level: 0, for_sale_flag: l.sale, created_by: u.username })} returning id`;
          id = String(it.id); created.push(`${l.name} (${code})`);
        } else {
          const [it] = await tx`select id from item where id = ${l.item} and enterprise_id = ${u.enterpriseId}`;
          if (!it) throw new Error('Item not found – refresh the page');
        }
        const [it] = await tx`select name, size_label from item where id = ${id}`;
        desc.push(`${it.name}${it.size_label ? ` ${it.size_label}` : ''} × ${l.qty}`);
        ids.push({ id, l });
      }
      const [f] = await tx`insert into finance_txn ${tx({ enterprise_id: u.enterpriseId, business_unit_id: o.business_unit_id, txn_date: date, txn_kind: 'EXPENSE', category_code: 'INVENTORY_PURCHASE',
        amount: total, payment_mode_code: o.payment_mode_code, description: `${desc.join(', ')}${o.description ? ` – ${o.description}` : ''}`, reference: o.reference ?? null, supplier_name: o.supplier_name ?? null, supplier_id: sup?.id ?? null, created_by: u.username })} returning id`;
      for (const { id, l } of ids)
        await tx`insert into stock_txn ${tx({ item_id: id, business_unit_id: o.business_unit_id, txn_date: date, txn_type_code: 'RECEIPT', quantity: l.qty, unit_price: l.cost,
          reference: o.reference ?? 'Purchase', remarks: o.supplier_name ? `Purchased from ${o.supplier_name}` : 'Purchase', finance_txn_id: f.id, created_by: u.username })}`;
    });
    return { msg: `Purchase of ₹${total} recorded as an expense and ${lines.reduce((t, l) => t + l.qty, 0)} item(s) added to stock.${created.length ? ` New item(s) in Inventory: ${created.join(', ')}.` : ''}` };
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
