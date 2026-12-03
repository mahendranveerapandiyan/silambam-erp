import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, money } from '@/lib/util';
import { previewCode } from '@/lib/structureCodes';
import { GST_STATES } from '@/lib/gst';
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
  const rows = await sql`select c.*, coalesce(x.n, 0)::int sales, coalesce(x.amt, 0) amount, x.last
    from customer c left join (select customer_id, count(*) n, sum(amount) amt, max(txn_date) last from finance_txn where customer_id is not null group by 1) x on x.customer_id = c.id
    where c.enterprise_id = ${u.enterpriseId}
      ${like ? sql`and (c.name ilike ${like} or c.trade_name ilike ${like} or c.code ilike ${like} or c.phone ilike ${like} or c.gstin ilike ${like} or c.city ilike ${like})` : sql``}
      ${f === 'B2B' ? sql`and c.gst_registered = 'Y'` : f === 'B2C' ? sql`and c.gst_registered = 'N'` : f === 'COMPANY' || f === 'INDIVIDUAL' ? sql`and c.customer_type = ${f}` : sql``}
    order by c.active_flag desc, c.name`;
  const e = rows.find((r) => String(r.id) === s(sp.edit)) ?? null;
  const view = rows.find((r) => String(r.id) === s(sp.view)) ?? null;
  const history = view ? await sql`select t.id, t.txn_date, t.amount, t.description, t.reference, t.payment_mode_code from finance_txn t where t.customer_id = ${view.id} order by t.txn_date desc, t.id desc limit 50` : [];
  const next = e ? null : await previewCode(u.enterpriseId, 'customers');
  const back = '/finance/customers';
  const chip = (k: string | null, l: string) => <Link href={`${back}?${new URLSearchParams({ ...(q ? { q } : {}), ...(k ? { f: k } : {}) })}`} className={`rounded-full border px-3 py-1 text-sm ${(f ?? null) === k ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>{l}</Link>;
  return (
    <div className="max-w-7xl">
      <PageHeader title="Customers" subtitle="People and businesses who buy from the store. GST-registered customers (B2B) carry their GSTIN; others are B2C." actions={<Link href="/inventory/sale?buyer=OTHER" className="btn">Sell Items</Link>} />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <form className="flex gap-2"><input name="q" defaultValue={q ?? ''} placeholder="Search name, phone, GSTIN, city" className="input w-72" />{f && <input type="hidden" name="f" value={f} />}<button className="btn">Search</button></form>
        {chip(null, 'All')}{chip('INDIVIDUAL', 'Individuals')}{chip('COMPANY', 'Companies')}{chip('B2B', 'GST registered (B2B)')}{chip('B2C', 'Unregistered (B2C)')}
      </div>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Code</th><th>Customer</th><th>Type</th><th>GST</th><th>State</th><th>Contact</th><th className="text-right">Purchases</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={r.active_flag === 'N' ? 'opacity-50' : ''}>
              <td className="font-mono text-xs">{r.code}</td>
              <td className="font-medium">{r.name}{r.trade_name && <div className="text-xs text-slate-500">trading as {r.trade_name}</div>}{r.active_flag === 'N' && <> <Badge>Inactive</Badge></>}</td>
              <td>{r.customer_type === 'COMPANY' ? <Badge color="blue">Company</Badge> : <Badge>Individual</Badge>}{r.constitution && <div className="text-xs text-slate-500">{r.constitution}</div>}</td>
              <td>{r.gst_registered === 'Y' ? <><Badge color="green">B2B</Badge><div className="font-mono text-xs">{r.gstin}</div></> : <Badge color="gray">B2C</Badge>}</td>
              <td className="text-sm">{GST_STATES[r.state_code] ?? '—'}{r.city && <div className="text-xs text-slate-500">{r.city}</div>}</td>
              <td className="text-sm">{r.contact_person && <div>{r.contact_person}</div>}{r.phone}{r.email && <div className="text-xs">{r.email}</div>}</td>
              <td className="text-right">{r.sales ? <>{money(r.amount)}<div className="text-xs text-slate-500">{r.sales} sale(s)</div></> : '—'}</td>
              <td className="whitespace-nowrap"><Link className="btn btn-sm" href={`${back}?view=${r.id}#history`}>Sales</Link>{write && <Link className="btn btn-sm ml-1" href={`${back}?edit=${r.id}#customer`}>Edit</Link>}</td>
            </tr>))}</tbody>
        </table>
        {!rows.length && <Empty>{q || f ? 'No customer matches.' : 'No customers yet – add the first one below.'}</Empty>}
      </div>
      {view && (
        <div id="history" className="card mb-4 overflow-x-auto">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Sales to {view.name}</h2><Link href={back} className="btn btn-sm">Close</Link></div>
          <table className="tbl"><thead><tr><th>Date</th><th>Items</th><th>Reference</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{history.map((h) => <tr key={h.id}><td>{fmtDate(h.txn_date)}</td><td className="text-sm">{h.description}</td><td>{h.reference}</td><td className="text-right">{money(h.amount)}</td></tr>)}</tbody></table>
          {!history.length && <Empty>No sales to this customer yet.</Empty>}
        </div>
      )}
      {write && (
        <form id="customer" key={e?.id ?? 'new'} action={saveCustomer.bind(null, e ? String(e.id) : null)} className="card space-y-3">
          <Back to={back} />
          <h2 className="h2">{e ? `Edit ${e.name}` : 'New Customer'}</h2>
          <CustomerForm c={e ? { ...e } : null} nextCode={next} />
          <div className="flex gap-2">
            <button className="btn btn-primary">{e ? 'Save' : 'Create'}</button>{e && <Link className="btn" href={back}>Cancel</Link>}
            {e && <ConfirmButton className="btn btn-danger ml-auto" name="_del" value="1" message={`Delete customer ${e.name}? Customers with sales cannot be deleted – set Active to No instead.`}>Delete</ConfirmButton>}
          </div>
        </form>
      )}
    </div>
  );
}
