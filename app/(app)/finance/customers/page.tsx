import Link from 'next/link';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, money } from '@/lib/util';
import { previewCode } from '@/lib/structureCodes';
import { GST_STATES } from '@/lib/gst';
import { termsLabel } from '@/lib/paymentTerms';
import { lookupOptions } from '@/lib/lookups';
import { todayISO } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { CustomerForm } from '@/components/CustomerForm';
import { saveCustomer } from './actions';

/** Customers (individuals and companies) with GST details; their purchases from Sell Items. */
export default async function Customers({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_CUSTOMER_PRV');
  const sp = await searchParams;
  const write = can(u, 'CD_CUSTOMER_PRV', 'WRITE');
  const q = s(sp.q), f = s(sp.f);
  const like = q ? `%${q}%` : null;
  const rows = await sql`select c.*, coalesce(x.n, 0)::int sales, coalesce(x.amt, 0) amount, x.last, coalesce(y.n, 0)::int bills, coalesce(y.amt, 0) bought
    from customer c left join (select customer_id, count(*) n, sum(amount) amt, max(txn_date) last from finance_txn where customer_id is not null group by 1) x on x.customer_id = c.id
    left join (select supplier_id, count(*) n, sum(amount) amt from finance_txn where supplier_id is not null and category_code = 'INVENTORY_PURCHASE' group by 1) y on y.supplier_id = c.id
    where c.enterprise_id = ${u.enterpriseId}
      ${like ? sql`and (c.name ilike ${like} or c.trade_name ilike ${like} or c.code ilike ${like} or c.phone ilike ${like} or c.gstin ilike ${like} or c.city ilike ${like})` : sql``}
      ${f === 'B2B' ? sql`and c.gst_registered = 'Y'` : f === 'B2C' ? sql`and c.gst_registered = 'N'` : f === 'COMPANY' || f === 'INDIVIDUAL' ? sql`and c.customer_type = ${f}` : f === 'SUPPLIER' ? sql`and c.is_supplier = 'Y'` : f === 'CUSTOMER' ? sql`and c.is_customer = 'Y'` : sql``}
    order by c.active_flag desc, c.name`;
  const e = rows.find((r) => String(r.id) === s(sp.edit)) ?? null;
  const view = rows.find((r) => String(r.id) === s(sp.view)) ?? null;
  const history = view ? await sql`select * from (
      select 'S' || t.id k, 'Sale' kind, t.txn_date d, t.amount, t.description, t.reference from finance_txn t where t.customer_id = ${view.id}
      union all select 'P' || t.id, case when t.payment_status = 'CREDIT' then 'Purchase (credit)' else 'Purchase' end, t.txn_date, -t.amount, t.description, t.reference
        from finance_txn t where t.supplier_id = ${view.id} and t.category_code = 'INVENTORY_PURCHASE'
      union all select 'R' || r.id, 'Return ' || r.return_number, r.return_date, r.amount, null, null from purchase_return r where r.supplier_id = ${view.id}
      union all select 'Y' || p.id, 'Paid to them', p.payment_date, null, p.remarks, p.reference from supplier_payment p where p.supplier_id = ${view.id}
    ) h order by d desc limit 80` : [];
  const pays = view ? await sql`select id, amount from supplier_payment where supplier_id = ${view.id}` : [];
  const next = e ? null : await previewCode(u.enterpriseId, 'customers');
  const [currencies, languages, titles, countries] = await Promise.all(['CURRENCY', 'LANGUAGE', 'TITLE', 'COUNTRY'].map((t) => lookupOptions(t, todayISO())));
  const contacts = e ? (await sql`select * from customer_contact where customer_id = ${e.id} order by seq, id`).map((c) => ({ ...(c as Record<string, any>), k: Number(c.id) })) : [];
  const documents = e ? (await sql`select id, file_name from customer_document where customer_id = ${e.id} order by id`).map((d) => ({ id: String(d.id), file_name: d.file_name as string | null })) : [];
  const back = '/finance/customers';
  const chip = (k: string | null, l: string) => <Link href={`${back}?${new URLSearchParams({ ...(q ? { q } : {}), ...(k ? { f: k } : {}) })}`} className={`rounded-full border px-3 py-1 text-sm ${(f ?? null) === k ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>{l}</Link>;
  return (
    <div className="max-w-7xl">
      <PageHeader title="Customers & Suppliers" subtitle="Everyone the store sells to or buys from – one record can be both. GST-registered parties (B2B) carry their GSTIN; others are B2C."
        actions={<><Link href="/inventory/sale?buyer=OTHER" className="btn">Sell Items</Link><Link href="/finance/purchase" className="btn">Inventory Purchase</Link><Link href="/finance/payables" className="btn">Payables</Link></>} />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <form className="flex gap-2"><input name="q" defaultValue={q ?? ''} placeholder="Search name, phone, GSTIN, city" className="input w-72" />{f && <input type="hidden" name="f" value={f} />}<button className="btn">Search</button></form>
        {chip(null, 'All')}{chip('CUSTOMER', 'Customers')}{chip('SUPPLIER', 'Suppliers')}{chip('INDIVIDUAL', 'Individuals')}{chip('COMPANY', 'Businesses')}{chip('B2B', 'GST registered')}{chip('B2C', 'Unregistered')}
      </div>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>GST</th><th>State</th><th>Contact</th><th className="text-right">Sold to them</th><th className="text-right">Bought from them</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={r.active_flag === 'N' ? 'opacity-50' : ''}>
              <td className="font-mono text-xs">{r.code}</td>
              <td className="font-medium">{r.name}{r.company_name && r.company_name !== r.name && <div className="text-xs text-slate-500">{r.company_name}</div>}
                <div className="mt-0.5 flex gap-1">{r.is_customer === 'Y' && <Badge color="blue">Customer</Badge>}{r.is_supplier === 'Y' && <Badge color="amber">Supplier</Badge>}</div>{r.active_flag === 'N' && <> <Badge>Inactive</Badge></>}</td>
              <td>{r.customer_type === 'COMPANY' ? <Badge color="blue">Business</Badge> : <Badge>Individual</Badge>}{r.constitution && <div className="text-xs text-slate-500">{r.constitution}</div>}</td>
              <td>{r.gst_treatment === 'REGISTERED' ? <><Badge color="green">Registered</Badge><div className="font-mono text-xs">{r.gstin}</div></> : r.gst_treatment === 'OVERSEAS' ? <Badge color="purple">Overseas</Badge> : <Badge color="gray">Unregistered</Badge>}
                {r.tax_preference === 'EXEMPT' && <div><Badge color="amber">Tax exempt</Badge></div>}<div className="text-xs text-slate-500">{termsLabel(r.payment_terms_code, r.credit_days)}</div></td>
              <td className="text-sm">{GST_STATES[r.state_code] ?? '—'}{r.city && <div className="text-xs text-slate-500">{r.city}</div>}</td>
              <td className="text-sm">{r.contact_person && <div>{r.contact_person}</div>}{r.phone}{r.email && <div className="text-xs">{r.email}</div>}</td>
              <td className="text-right">{r.sales ? <>{money(r.amount)}<div className="text-xs text-slate-500">{r.sales} sale(s)</div></> : '—'}</td>
              <td className="text-right">{r.bills ? <>{money(r.bought)}<div className="text-xs text-slate-500">{r.bills} bill(s)</div></> : '—'}</td>
              <td className="whitespace-nowrap"><Link className="btn btn-sm" href={`${back}?view=${r.id}#history`}>History</Link>{write && <Link className="btn btn-sm ml-1" href={`${back}?edit=${r.id}#customer`}>Edit</Link>}</td>
            </tr>))}</tbody>
        </table>
        {!rows.length && <Empty>{q || f ? 'No customer matches.' : 'No customers yet – add the first one below.'}</Empty>}
      </div>
      {view && (
        <div id="history" className="card mb-4 overflow-x-auto">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">History – {view.name}</h2>
            <div className="flex gap-1">{view.is_supplier === 'Y' && <Link href={`/finance/payables?supplier=${view.id}#detail`} className="btn btn-sm">Payables</Link>}<Link href={back} className="btn btn-sm">Close</Link></div></div>
          <table className="tbl"><thead><tr><th>Date</th><th></th><th>Items / details</th><th>Reference</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{history.map((h) => {
              const amt = h.kind === 'Paid to them' ? Number(pays.find((p) => `Y${p.id}` === h.k)?.amount ?? 0) : Number(h.amount);
              return <tr key={h.k}><td>{fmtDate(h.d)}</td><td><Badge color={h.kind === 'Sale' ? 'green' : h.kind.startsWith('Return') ? 'purple' : 'amber'}>{h.kind}</Badge></td><td className="text-sm">{h.description}</td><td>{h.reference}</td><td className="text-right">{money(Math.abs(amt))}</td></tr>;
            })}</tbody></table>
          {!history.length && <Empty>Nothing yet.</Empty>}
        </div>
      )}
      {write && (
        <form id="customer" key={e?.id ?? 'new'} action={saveCustomer.bind(null, e ? String(e.id) : null)} className="card space-y-3">
          <Back to={back} />
          <h2 className="h2">{e ? `Edit ${e.name}` : f === 'SUPPLIER' ? 'New Supplier' : 'New Customer / Supplier'}</h2>
          <CustomerForm c={e ? { ...e } : null} nextCode={next} asSupplier={f === 'SUPPLIER'} currencies={currencies} languages={languages} titles={titles} countries={countries} contacts={contacts} documents={documents} />
          <div className="grid gap-3 sm:grid-cols-3" data-customer-extra><AdditionalFields enterpriseId={u.enterpriseId} context="CUSTOMER" attributes={e?.attributes} dateField="_none" /></div>
          <RequiredMarks enterpriseId={u.enterpriseId} page="CUSTOMER" />
          <div className="flex gap-2">
            <button className="btn btn-primary">{e ? 'Save' : 'Create'}</button>{e && <Link className="btn" href={back}>Cancel</Link>}
            {e && <ConfirmButton className="btn btn-danger ml-auto" name="_del" value="1" message={`Delete ${e.name}? Parties with sales or purchases cannot be deleted – set Active to No instead.`}>Delete</ConfirmButton>}
          </div>
        </form>
      )}
    </div>
  );
}
