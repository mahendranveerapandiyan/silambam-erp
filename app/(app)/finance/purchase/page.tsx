import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lookupOptions } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { PageHeader, Flash, Field, Select, Back, Empty, type SP } from '@/components/ui';
import { PurchaseLines } from '@/components/PurchaseLines';
import { ShowFor } from '@/components/client';
import { savePurchase } from '../actions';

/** Inventory purchase: one expense in Finance, the items straight into stock at the business unit. */
export default async function InventoryPurchase({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  const asOf = await getAsOf();
  const [bus, modes, cats] = [await refOptions('business-units', u.enterpriseId, asOf), await lookupOptions('PAYMENT_MODE', asOf), await lookupOptions('ITEM_CATEGORY', asOf)];
  // last purchase cost of each item (else its sale price) as the starting unit cost
  const items = (await sql`select i.id, i.code, i.name, i.size_label, i.unit_price,
      (select t.unit_price from stock_txn t where t.item_id = i.id and t.txn_type_code = 'RECEIPT' and t.unit_price is not null order by t.txn_date desc, t.id desc limit 1) last_cost
    from item i where i.enterprise_id = ${u.enterpriseId} and i.active_flag = 'Y' order by i.name, i.size_label`)
    .map((i) => ({ value: String(i.id), label: `${i.name}${i.size_label ? ` – ${i.size_label}` : ''} (${i.code})`, cost: Number(i.last_cost ?? i.unit_price ?? 0) }));
  const suppliers = (await sql`select id, code, name, city, payment_terms, credit_days from supplier where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name`)
    .map((x) => ({ value: String(x.id), label: `${x.name}${x.city ? ` – ${x.city}` : ''}${x.credit_days ? ` (${x.credit_days} days credit)` : x.payment_terms ? ` (${x.payment_terms})` : ''}`, code: x.code }));
  const recent = await sql`select f.id, f.txn_date, f.amount, f.supplier_name, f.reference, f.description, f.payment_status, f.due_date,
      (select name from business_unit_f b where b.id = f.business_unit_id order by effective_start_date desc limit 1) bu
    from finance_txn f where f.enterprise_id = ${u.enterpriseId} and f.category_code = 'INVENTORY_PURCHASE' order by f.txn_date desc, f.id desc limit 10`;
  return (
    <div className="max-w-5xl">
      <PageHeader title="Inventory Purchase" subtitle="Items bought for the store: recorded as an expense in Finance and added to stock at the business unit in one step." actions={<Link href="/finance" className="btn">Income &amp; Expenses</Link>} />
      <Flash sp={await searchParams} />
      <form action={savePurchase} className="card mb-4 space-y-4">
        <Back to="/finance/purchase" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date *"><input type="date" name="txn_date" defaultValue={todayISO()} max={todayISO()} required className="input" /></Field>
          <Field label="Business Unit (stock goes here) *"><Select name="business_unit_id" options={bus} value={bus.length === 1 ? bus[0].value : null} required /></Field>
          <Field label="Payment *"><select name="payment_status" defaultValue="PAID" className="input"><option value="PAID">Paid now</option><option value="CREDIT">On credit – pay the supplier later</option></select></Field>
          <div data-show-for-payment_status="PAID"><Field label="Paid by *"><Select name="payment_mode_code" options={modes} value="CASH" empty={false} /></Field></div>
          <div data-show-for-payment_status="CREDIT"><Field label="Due date" help="Empty = the supplier's credit days"><input type="date" name="due_date" className="input" /></Field></div>
          <div><Field label="Supplier"><Select name="supplier_id" options={suppliers} empty="— No supplier (e.g. a local shop) —" /></Field>
            <Link className="link mt-0.5 block text-xs" href="/finance/suppliers#supplier">+ Add a new supplier</Link></div>
          <Field label="Bill / Invoice No."><input name="reference" className="input" /></Field>
          <Field label="Notes"><input name="description" className="input" /></Field>
          <Field label="Bill (photo or PDF)"><input type="file" name="bill" accept="image/*,application/pdf" className="input" /></Field>
        </div>
        <ShowFor select="payment_status" />
        <PurchaseLines items={items} categories={cats} />
        <button className="btn btn-primary">Record Purchase</button>
      </form>
      <div className="card overflow-x-auto">
        <h2 className="h2">Recent purchases</h2>
        <table className="tbl"><thead><tr><th>Date</th><th>Business Unit</th><th>Supplier</th><th>Bill</th><th>Items</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{recent.map((r) => <tr key={r.id}><td>{fmtDate(r.txn_date)}</td><td>{r.bu}</td><td>{r.supplier_name}</td><td>{r.reference}</td><td className="text-sm">{r.description}</td><td className="text-right">{money(r.amount)}{r.payment_status === 'CREDIT' && <div className="text-xs text-amber-700">on credit · due {fmtDate(r.due_date)}</div>}</td></tr>)}</tbody></table>
        {!recent.length && <Empty>No purchases yet.</Empty>}
        <p className="muted mt-2">To undo a purchase, delete it in Income &amp; Expenses – its stock is taken back out (only while that stock is still there).</p>
      </div>
    </div>
  );
}
