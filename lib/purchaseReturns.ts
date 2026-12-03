import 'server-only';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import { todayISO } from './util';
import { assertFinanceOpen } from './financeLock';

/*
 * Purchase returns: items of an inventory purchase go back to the supplier.
 *  Stock leaves the purchase's business unit (stock_txn PURCHASE_RETURN).
 *  REFUND – the supplier pays back: income "Purchase Return Refund" in Finance.
 *  CREDIT – a credit note: the supplier's credit balance grows (shown on Finance › Suppliers).
 */

/** What can still go back from a purchase: bought, already returned, in stock now at its business unit. */
export async function returnableLines(db: Tx | typeof sql, purchaseId: string) {
  return db`select t.item_id, i.code, i.name, i.size_label, sum(t.quantity) bought, max(t.unit_price) unit_cost, f.business_unit_id,
      coalesce((select sum(l.quantity) from purchase_return_line l join purchase_return r on r.id = l.return_id where r.purchase_txn_id = f.id and l.item_id = t.item_id), 0) returned,
      coalesce((select sum(s.quantity) from stock_txn s where s.item_id = t.item_id and s.business_unit_id = f.business_unit_id), 0) in_stock
    from finance_txn f join stock_txn t on t.finance_txn_id = f.id and t.txn_type_code = 'RECEIPT' join item i on i.id = t.item_id
    where f.id = ${purchaseId}
    group by t.item_id, i.code, i.name, i.size_label, f.business_unit_id, f.id order by i.name`;
}

/** Total of the credit notes received from a supplier (returns settled as CREDIT). */
export async function supplierCredit(db: Tx | typeof sql, supplierId: string) {
  const [r] = await db`select coalesce(sum(amount), 0) c from purchase_return where supplier_id = ${supplierId} and settlement_code = 'CREDIT'`;
  return Number(r.c);
}

async function nextNumber(tx: Tx, enterpriseId: string) {
  const [r] = await tx`select coalesce(max(nullif(regexp_replace(return_number, '\\D', '', 'g'), '')::int), 0) + 1 n from purchase_return where enterprise_id = ${enterpriseId}`;
  return `PRN-${String(r.n).padStart(4, '0')}`;
}

export type ReturnInput = {
  purchaseId: string; date: string; reason: string; remarks: string | null; settlement: 'REFUND' | 'CREDIT'; paymentMode: string | null;
  lines: { itemId: string; qty: number; cost: number }[];
};

export async function createPurchaseReturn(u: SessionUser, p: ReturnInput) {
  if (!p.reason) throw new Error('Choose why the items go back');
  if (p.date > todayISO()) throw new Error('The return date cannot be in the future');
  if (p.settlement === 'REFUND' && !p.paymentMode) throw new Error('Choose how the supplier refunded the money');
  const lines = p.lines.filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('Enter the quantity going back for at least one item');
  await assertFinanceOpen(u, p.date);
  return sql.begin(async (tx) => {
    const [f] = await tx`select * from finance_txn where id = ${p.purchaseId} and enterprise_id = ${u.enterpriseId} and category_code = 'INVENTORY_PURCHASE' for update`;
    if (!f) throw new Error('Purchase not found');
    if (p.date < f.txn_date) throw new Error('The return cannot be dated before the purchase');
    const avail = new Map((await returnableLines(tx, p.purchaseId)).map((r) => [String(r.item_id), r]));
    let amount = 0;
    for (const l of lines) {
      const a = avail.get(l.itemId);
      if (!a) throw new Error('An item is not part of this purchase');
      if (!Number.isInteger(l.qty)) throw new Error(`${a.name}: return whole quantities`);
      const left = Number(a.bought) - Number(a.returned);
      if (l.qty > left) throw new Error(`${a.name}: only ${left} of this purchase can still go back`);
      if (l.qty > Number(a.in_stock)) throw new Error(`${a.name}: only ${Number(a.in_stock)} in stock at this branch – the rest has been sold or handed over`);
      if (!(l.cost >= 0)) throw new Error(`${a.name}: the return value cannot be negative`);
      amount += l.qty * l.cost;
    }
    amount = Math.round(amount * 100) / 100;
    if (!(amount > 0)) throw new Error('The return value must be more than 0');
    const number = await nextNumber(tx, u.enterpriseId);
    const [r] = await tx`insert into purchase_return ${tx({
      enterprise_id: u.enterpriseId, return_number: number, purchase_txn_id: f.id, supplier_id: f.supplier_id, business_unit_id: f.business_unit_id,
      return_date: p.date, reason_code: p.reason, remarks: p.remarks, settlement_code: p.settlement, payment_mode_code: p.settlement === 'REFUND' ? p.paymentMode : null,
      amount, created_by: u.username,
    })} returning id`;
    const desc: string[] = [];
    for (const l of lines) {
      const a = avail.get(l.itemId)!;
      await tx`insert into purchase_return_line (return_id, item_id, quantity, unit_cost) values (${r.id}, ${l.itemId}, ${l.qty}, ${l.cost})`;
      await tx`insert into stock_txn ${tx({ item_id: l.itemId, business_unit_id: f.business_unit_id, txn_date: p.date, txn_type_code: 'PURCHASE_RETURN', quantity: -l.qty, unit_price: l.cost,
        reference: number, remarks: `Returned to ${f.supplier_name ?? 'supplier'}${f.reference ? ` (bill ${f.reference})` : ''}`, purchase_return_id: r.id, created_by: u.username })}`;
      desc.push(`${a.name}${a.size_label ? ` ${a.size_label}` : ''} × ${l.qty}`);
    }
    if (p.settlement === 'REFUND') {
      const [inc] = await tx`insert into finance_txn ${tx({ enterprise_id: u.enterpriseId, business_unit_id: f.business_unit_id, txn_date: p.date, txn_kind: 'INCOME', category_code: 'PURCHASE_RETURN',
        amount, payment_mode_code: p.paymentMode, description: `Return ${number} to ${f.supplier_name ?? 'supplier'}: ${desc.join(', ')}`, reference: f.reference ?? number,
        supplier_name: f.supplier_name, supplier_id: f.supplier_id, created_by: u.username })} returning id`;
      await tx`update purchase_return set refund_txn_id = ${inc.id} where id = ${r.id}`;
    }
    return { number, amount, settlement: p.settlement, supplier: f.supplier_name as string | null };
  });
}

/** Undo a return: the items come back into stock and the refund entry goes. */
export async function deletePurchaseReturn(u: SessionUser, id: string) {
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from purchase_return where id = ${id} and enterprise_id = ${u.enterpriseId} for update`;
    if (!r) throw new Error('Return not found');
    await assertFinanceOpen(u, r.return_date);
    if (r.refund_txn_id) await tx`delete from finance_txn where id = ${r.refund_txn_id}`;
    await tx`delete from purchase_return where id = ${id}`; // its lines and stock rows go with it
    return r.return_number as string;
  });
}
