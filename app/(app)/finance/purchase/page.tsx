import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lookupOptions } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { PageHeader, Flash, Field, Select, Back, Empty, type SP, s } from '@/components/ui';
import { PurchaseLines } from '@/components/PurchaseLines';
import { PurchaseTerms } from '@/components/PurchaseTerms';
import { termsLabel } from '@/lib/paymentTerms';
import { savePurchase, saveOldStock } from '../actions';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';

/** Inventory purchase: one expense in Finance, the items straight into stock at the business unit. */
export default async function InventoryPurchase({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV', 'WRITE');
  const asOf = await getAsOf();
  const [bus, modes, cats] = [await refOptions('business-units', u.enterpriseId, asOf), await lookupOptions('PAYMENT_MODE', asOf), await lookupOptions('ITEM_CATEGORY', asOf)];
  // last purchase cost of each item (else its sale price) as the starting unit cost
  const items = (await sql`select i.id, i.code, i.name, i.size_label, i.unit_price, i.hsn_code, lc.base_cost last_cost, lc.gst_rate last_gst
    from item i left join lateral (select coalesce(t.base_cost, t.unit_price) base_cost, t.gst_rate from stock_txn t where t.item_id = i.id and t.txn_type_code = 'RECEIPT' and t.unit_price is not null order by t.txn_date desc, t.id desc limit 1) lc on true
    where i.enterprise_id = ${u.enterpriseId} and i.active_flag = 'Y' order by i.name, i.size_label`)
    .map((i) => ({ value: String(i.id), label: `${i.name}${i.size_label ? ` – ${i.size_label}` : ''} (${i.code})`, cost: Number(i.last_cost ?? i.unit_price ?? 0), gst: Number(i.last_gst ?? 0), hsn: String(i.hsn_code ?? '') }));
  const suppliers = (await sql`select id, code, name, city, payment_terms_code, credit_days from customer where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' and is_supplier = 'Y' order by name`)
    .map((x) => ({ value: String(x.id), terms: String(x.payment_terms_code ?? 'DUE_ON_RECEIPT'), creditDays: x.credit_days === null ? null : Number(x.credit_days), label: `${x.name}${x.city ? ` – ${x.city}` : ''} (${termsLabel(x.payment_terms_code, x.credit_days)})`, code: x.code }));
  const sp = await searchParams;
  const old = s(sp.mode) === 'old';
  const oldRows = old ? await sql`select t.id, t.txn_date, t.quantity, t.unit_price, t.remarks, t.created_by, i.name, i.size_label,
      (select name from business_unit_f b where b.id = t.business_unit_id order by effective_start_date desc limit 1) bu
    from stock_txn t join item i on i.id = t.item_id where i.enterprise_id = ${u.enterpriseId} and t.txn_type_code = 'OPENING' order by t.txn_date desc, t.id desc limit 30` : [];
  const recent = await sql`select f.id, f.txn_date, f.bill_date, f.amount, f.taxable_amount, coalesce(f.cgst_amount, 0) + coalesce(f.sgst_amount, 0) + coalesce(f.igst_amount, 0) gst, f.supplier_name, f.reference, f.description, f.payment_status, f.due_date,
      (select name from business_unit_f b where b.id = f.business_unit_id order by effective_start_date desc limit 1) bu
    from finance_txn f where f.enterprise_id = ${u.enterpriseId} and f.category_code = 'INVENTORY_PURCHASE' order by f.txn_date desc, f.id desc limit 10`;
  return (
    <div className="max-w-5xl">
      <PageHeader title="Inventory Purchase" subtitle={old ? 'Old stock addition: items already in the store, added to stock without a purchase – no bill, supplier, GST or Finance entry.' : 'Items bought for the store: recorded as an expense in Finance and added to stock at the business unit in one step.'}
        actions={<Link href="/finance" className="btn">Income &amp; Expenses</Link>} />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Record">
        <Link href="/finance/purchase" className={`rounded-full border px-4 py-1.5 text-sm ${!old ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>Purchase (with bill)</Link>
        <Link href="/finance/purchase?mode=old" className={`rounded-full border px-4 py-1.5 text-sm ${old ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>Old stock addition</Link>
      </div>
      {old ? (
        <>
          <form action={saveOldStock} className="card mb-4 space-y-4" data-old-stock>
            <Back to="/finance/purchase?mode=old" />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Date *" help="When the stock was counted"><input type="date" name="txn_date" defaultValue={todayISO()} max={todayISO()} required className="input" /></Field>
              <Field label="Business Unit (stock goes here) *"><Select name="business_unit_id" options={bus} value={bus.length === 1 ? bus[0].value : null} required /></Field>
              <Field label="Notes"><input name="description" className="input" placeholder="e.g. Stock count before using the app" /></Field>
            </div>
            <PurchaseLines items={items} categories={cats} stockOnly />
            <button className="btn btn-primary">Add to Stock</button>
          </form>
          <div className="card overflow-x-auto">
            <h2 className="h2">Recent old stock additions</h2>
            <table className="tbl"><thead><tr><th>Date</th><th>Business Unit</th><th>Item</th><th className="text-right">Quantity</th><th className="text-right">Value / unit</th><th>Notes</th><th>By</th></tr></thead>
              <tbody>{oldRows.map((r) => <tr key={r.id}><td>{fmtDate(r.txn_date)}</td><td>{r.bu}</td><td>{r.name}{r.size_label ? ` – ${r.size_label}` : ''}</td><td className="text-right">{Number(r.quantity)}</td><td className="text-right">{r.unit_price === null ? '—' : money(r.unit_price)}</td><td className="text-sm">{r.remarks}</td><td className="text-xs">{r.created_by}</td></tr>)}</tbody></table>
            {!oldRows.length && <Empty>None yet.</Empty>}
            <p className="muted mt-2">To correct one, use Inventory › Stock Entry with an adjustment.</p>
          </div>
        </>
      ) : (<>
      <form action={savePurchase} className="card mb-4 space-y-4">
        <Back to="/finance/purchase" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Purchase Date *" help="When the items came in"><input type="date" name="txn_date" defaultValue={todayISO()} max={todayISO()} required className="input" /></Field>
          <Field label="Business Unit (stock goes here) *"><Select name="business_unit_id" options={bus} value={bus.length === 1 ? bus[0].value : null} required /></Field>
          <PurchaseTerms suppliers={suppliers} modes={modes} today={todayISO()} />
          <Field label="Notes"><input name="description" className="input" /></Field>
          <Field label="Bill (photo or PDF)"><input type="file" name="bill" accept="image/*,application/pdf" className="input" /></Field>
          <AdditionalFields enterpriseId={u.enterpriseId} context="PURCHASE" dateField="txn_date" />
        </div>
        <RequiredMarks enterpriseId={u.enterpriseId} page="PURCHASE" />
        <PurchaseLines items={items} categories={cats} />
        <button className="btn btn-primary">Record Purchase</button>
      </form>
      <div className="card overflow-x-auto">
        <h2 className="h2">Recent purchases</h2>
        <table className="tbl"><thead><tr><th>Date</th><th>Business Unit</th><th>Supplier</th><th>Bill</th><th>Items</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{recent.map((r) => <tr key={r.id}><td>{fmtDate(r.txn_date)}</td><td>{r.bu}</td><td>{r.supplier_name}</td><td>{r.reference}{r.bill_date && <div className="text-xs text-slate-500">dated {fmtDate(r.bill_date)}</div>}</td><td className="text-sm">{r.description}</td><td className="text-right">{money(r.amount)}{Number(r.gst) > 0 && <div className="text-xs text-slate-500">incl. GST {money(r.gst)}</div>}{r.payment_status === 'CREDIT' && <div className="text-xs text-amber-700">on credit · due {fmtDate(r.due_date)}</div>}</td></tr>)}</tbody></table>
        {!recent.length && <Empty>No purchases yet.</Empty>}
        <p className="muted mt-2">To undo a purchase, delete it in Income &amp; Expenses – its stock is taken back out (only while that stock is still there).</p>
      </div>
      </>)}
    </div>
  );
}
