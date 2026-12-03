import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, money } from '@/lib/util';
import { previewCode } from '@/lib/structureCodes';
import { PageHeader, Flash, Field, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { saveSupplier } from './actions';

/** Supplier master: contact, tax and bank details; purchases per supplier. */
export default async function Suppliers({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_SUPPLIER_PRV');
  const sp = await searchParams;
  const write = can(u, 'CD_SUPPLIER_PRV', 'WRITE');
  const q = s(sp.q);
  const like = q ? `%${q}%` : null;
  const rows = await sql`select s.*, coalesce(p.n, 0)::int purchases, coalesce(p.amt, 0) amount, p.last,
      coalesce((select sum(amount) from purchase_return r where r.supplier_id = s.id), 0) returned,
      coalesce((select sum(amount) from purchase_return r where r.supplier_id = s.id and r.settlement_code = 'CREDIT'), 0) credit
    from supplier s left join (select supplier_id, count(*) n, sum(amount) amt, max(txn_date) last from finance_txn where category_code = 'INVENTORY_PURCHASE' group by 1) p on p.supplier_id = s.id
    where s.enterprise_id = ${u.enterpriseId} ${like ? sql`and (s.name ilike ${like} or s.code ilike ${like} or s.phone ilike ${like} or s.city ilike ${like})` : sql``}
    order by s.active_flag desc, s.name`;
  const e = rows.find((r) => String(r.id) === s(sp.edit)) ?? null;
  const view = rows.find((r) => String(r.id) === s(sp.view)) ?? null;
  const history = view ? await sql`select * from (
      select 'P' || f.id k, 'Purchase' kind, f.txn_date d, f.amount, f.reference, f.description, (select name from business_unit_f b where b.id = f.business_unit_id order by effective_start_date desc limit 1) bu, null settlement
        from finance_txn f where f.supplier_id = ${view.id} and f.category_code = 'INVENTORY_PURCHASE'
      union all
      select 'R' || r.id, 'Return ' || r.return_number, r.return_date, -r.amount, null, (select string_agg(i.name || ' × ' || trim(to_char(l.quantity, 'FM999990.##')), ', ') from purchase_return_line l join item i on i.id = l.item_id where l.return_id = r.id),
        (select name from business_unit_f b where b.id = r.business_unit_id order by effective_start_date desc limit 1), r.settlement_code
        from purchase_return r where r.supplier_id = ${view.id}) x order by d desc limit 80` : [];
  const next = e ? null : await previewCode(u.enterpriseId, 'suppliers');
  const back = '/finance/suppliers';
  return (
    <div className="max-w-7xl">
      <PageHeader title="Suppliers" subtitle="Who the store buys from. Choose them on Finance › Inventory Purchase." actions={<Link href="/finance/purchase" className="btn">Inventory Purchase</Link>} />
      <Flash sp={sp} />
      <form className="mb-3 flex gap-2"><input name="q" defaultValue={q ?? ''} placeholder="Search name, code, phone, city" className="input max-w-sm" /><button className="btn">Search</button></form>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Code</th><th>Supplier</th><th>Contact</th><th>GSTIN</th><th>City</th><th className="text-right">Purchases</th><th className="text-right">Returns</th><th>Last</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={r.active_flag === 'N' ? 'opacity-50' : ''}>
              <td className="font-mono text-xs">{r.code}</td>
              <td className="font-medium">{r.name}{r.active_flag === 'N' && <> <Badge>Inactive</Badge></>}{r.payment_terms && <div className="text-xs text-slate-500">{r.payment_terms}</div>}</td>
              <td className="text-sm">{r.contact_person}{r.phone && <div className="text-xs">{r.phone}</div>}{r.email && <div className="text-xs">{r.email}</div>}</td>
              <td className="font-mono text-xs">{r.gstin}</td><td>{r.city}</td>
              <td className="text-right">{r.purchases ? <>{money(r.amount)}<div className="text-xs text-slate-500">{r.purchases} bill(s)</div></> : '—'}</td>
              <td className="text-right">{Number(r.returned) ? <>{money(r.returned)}{Number(r.credit) > 0 && <div className="text-xs text-purple-700">credit {money(r.credit)}</div>}</> : '—'}</td>
              <td className="text-sm">{r.last ? fmtDate(r.last) : '—'}</td>
              <td className="whitespace-nowrap"><Link className="btn btn-sm" href={`${back}?view=${r.id}#history`}>Purchases</Link>{write && <Link className="btn btn-sm ml-1" href={`${back}?edit=${r.id}#supplier`}>Edit</Link>}</td>
            </tr>))}</tbody>
        </table>
        {!rows.length && <Empty>{q ? 'No supplier matches.' : 'No suppliers yet – add the first one below.'}</Empty>}
      </div>

      {view && (
        <div id="history" className="card mb-4 overflow-x-auto">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Purchases from {view.name}</h2><Link href={back} className="btn btn-sm">Close</Link></div>
          <table className="tbl"><thead><tr><th>Date</th><th></th><th>Business Unit</th><th>Bill</th><th>Items</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{history.map((h) => <tr key={h.k} className={Number(h.amount) < 0 ? 'text-purple-800' : ''}><td>{fmtDate(h.d)}</td>
              <td>{Number(h.amount) < 0 ? <Badge color="purple">{h.kind} · {h.settlement === 'CREDIT' ? 'credit note' : 'refund'}</Badge> : h.kind}</td><td>{h.bu}</td><td>{h.reference}</td><td className="text-sm">{h.description}</td><td className="text-right">{Number(h.amount) < 0 ? `− ${money(-Number(h.amount))}` : money(h.amount)}</td></tr>)}</tbody></table>
          {Number(view.credit) > 0 && <p className="mt-2 text-sm text-purple-800">Credit notes from {view.name}: <b>{money(view.credit)}</b> – settle it against their next bill.</p>}
          {!history.length && <Empty>No purchases from this supplier yet.</Empty>}
        </div>
      )}

      {write && (
        <form id="supplier" key={e?.id ?? 'new'} action={saveSupplier.bind(null, e ? String(e.id) : null)} className="card">
          <Back to={back} />
          <h2 className="h2">{e ? `Edit ${e.name}` : 'New Supplier'}</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            {e ? <Field label="Code"><input value={e.code} readOnly className="input bg-slate-50 font-mono" /></Field>
              : next ? <Field label="Code" help="Generated"><input value={next} readOnly aria-label="Next supplier code" className="input bg-slate-50 font-mono" /></Field>
              : <Field label="Code *"><input name="code" required className="input uppercase" /></Field>}
            <Field label="Supplier Name *" className="sm:col-span-2"><input name="name" defaultValue={e?.name ?? ''} required className="input" /></Field>
            <Field label="Active"><select name="active_flag" defaultValue={e?.active_flag ?? 'Y'} className="input"><option value="Y">Yes</option><option value="N">No</option></select></Field>
            <Field label="Contact Person"><input name="contact_person" defaultValue={e?.contact_person ?? ''} className="input" /></Field>
            <Field label="Phone"><input name="phone" defaultValue={e?.phone ?? ''} className="input" inputMode="tel" /></Field>
            <Field label="Email"><input name="email" type="email" defaultValue={e?.email ?? ''} className="input" /></Field>
            <Field label="GSTIN"><input name="gstin" defaultValue={e?.gstin ?? ''} maxLength={15} className="input uppercase" placeholder="33ABCDE1234F1Z5" /></Field>
            <Field label="Address" className="sm:col-span-2"><input name="address" defaultValue={e?.address ?? ''} className="input" /></Field>
            <Field label="City"><input name="city" defaultValue={e?.city ?? ''} className="input" /></Field>
            <Field label="Credit Days" help="Bills on credit are due this many days after purchase"><input name="credit_days" type="number" min={0} max={365} defaultValue={e?.credit_days ?? ''} className="input" /></Field>
            <Field label="Payment Terms"><input name="payment_terms" defaultValue={e?.payment_terms ?? ''} className="input" placeholder="e.g. Cash on delivery, 15 days credit" /></Field>
            <Field label="Bank / UPI Details" className="sm:col-span-2"><input name="bank_details" defaultValue={e?.bank_details ?? ''} className="input" placeholder="A/c no., IFSC or UPI ID" /></Field>
            <Field label="Notes" className="sm:col-span-2"><input name="notes" defaultValue={e?.notes ?? ''} className="input" /></Field>
          </div>
          <div className="mt-3 flex gap-2">
            <button className="btn btn-primary">{e ? 'Save' : 'Create'}</button>{e && <Link className="btn" href={back}>Cancel</Link>}
            {e && <ConfirmButton className="btn btn-danger ml-auto" name="_del" value="1" message={`Delete supplier ${e.name}? Suppliers with purchases cannot be deleted – set Active to No instead.`}>Delete</ConfirmButton>}
          </div>
        </form>
      )}
    </div>
  );
}
