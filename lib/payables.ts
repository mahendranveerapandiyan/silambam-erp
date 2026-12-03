import 'server-only';
import { sql, type Tx } from './db';
import { todayISO } from './util';

/*
 * What we owe suppliers.
 *  Bills on credit (inventory purchases with payment_status CREDIT) are owed.
 *  Payments to the supplier and credit notes (purchase returns settled as CREDIT) reduce it.
 *  They settle the oldest bills first. A negative balance is credit the supplier still owes us.
 */

export type Bill = { id: string; txn_date: string; bill_date: string | null; due_date: string | null; reference: string | null; amount: number; settled: number; open: number; overdue: boolean };

export async function supplierLedger(db: Tx | typeof sql, supplierId: string) {
  const bills = await db`select id, txn_date, bill_date, due_date, reference, amount from finance_txn
    where supplier_id = ${supplierId} and category_code = 'INVENTORY_PURCHASE' and payment_status = 'CREDIT' order by txn_date, id`;
  const [p] = await db`select coalesce(sum(amount), 0) a from supplier_payment where supplier_id = ${supplierId}`;
  const [c] = await db`select coalesce(sum(amount), 0) a from purchase_return where supplier_id = ${supplierId} and settlement_code = 'CREDIT'`;
  const paid = Number(p.a), credit = Number(c.a);
  let pool = paid + credit;
  const today = todayISO();
  const out: Bill[] = bills.map((b) => {
    const amt = Number(b.amount), s = Math.min(pool, amt);
    pool = Math.round((pool - s) * 100) / 100;
    const open = Math.round((amt - s) * 100) / 100;
    return { id: String(b.id), txn_date: b.txn_date, bill_date: b.bill_date, due_date: b.due_date, reference: b.reference, amount: amt, settled: s, open, overdue: open > 0 && !!b.due_date && b.due_date < today };
  });
  const owed = out.reduce((t, b) => t + b.amount, 0);
  const balance = Math.round((owed - paid - credit) * 100) / 100;
  return { bills: out, owed, paid, credit, balance, outstanding: Math.max(balance, 0), creditAvailable: Math.max(-balance, 0), overdue: out.filter((b) => b.overdue).reduce((t, b) => t + b.open, 0) };
}

/** Every supplier's balance (for the payables list and the supplier page). */
export async function allSupplierBalances(enterpriseId: string) {
  const sups = await sql`select id, code, name, phone, credit_days, payment_terms_code, active_flag from customer where enterprise_id = ${enterpriseId} and (is_supplier = 'Y' or exists (select 1 from finance_txn f where f.supplier_id = customer.id)) order by name`;
  const rows: (Record<string, any> & Awaited<ReturnType<typeof supplierLedger>>)[] = [];
  for (const s of sups) rows.push({ ...(s as Record<string, any>), ...(await supplierLedger(sql, String(s.id))) });
  return rows;
}
