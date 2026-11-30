import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, canAny } from '@/lib/auth';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { fmtDate, money, todayISO } from '@/lib/util';
import { resolvePeriod, monthLabel } from '@/lib/period';
import { PageHeader, Select, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit, PrintButton } from '@/components/client';
import { PeriodFilter } from '@/components/PeriodFilter';
import { ItemRequestTabs } from '@/components/ItemRequestTabs';

const n = (v: unknown) => Number(v ?? 0);
const qty = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Item Request reports: items out, overdue history, lost / damaged value, most requested items. */
export default async function ItemReports({ searchParams }: { searchParams: SP }) {
  const u = await requireUser();
  if (!canAny(u, ['CD_ITEM_REPORT_PRV', 'CD_ITEM_ISSUE_PRV', 'CD_ITEM_REQUEST_SETUP_PRV'])) notFound();
  const sp = await searchParams;
  const E = u.enterpriseId, today = todayISO();
  const per = await resolvePeriod(E, sp, { allMonths: true, defaultAll: true });
  const bu = s(sp.bu);
  const bus = await refOptions('business-units', E, today);
  const buF = bu ? sql`and r.business_unit_id = ${bu}` : sql``;
  const period = per.month ? monthLabel(per.month) : per.ay?.label ?? '';
  const staffName = sql`(select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = r.person_id order by effective_start_date desc limit 1)`;
  const buName = sql`(select name from business_unit_f b where b.id = r.business_unit_id order by effective_start_date desc limit 1)`;

  const [tot] = await sql`select count(*)::int requests,
      count(*) filter (where status_code in ('APPROVED', 'ISSUED', 'RETURNED', 'CLOSED'))::int approved,
      count(*) filter (where status_code = 'REJECTED')::int rejected,
      coalesce(sum(charged_amount) filter (where charge_mode = 'PAID'), 0) income,
      count(*) filter (where charge_mode = 'FREE')::int free_n
    from item_request r where r.enterprise_id = ${E} and r.creation_date::date between ${per.from} and ${per.to} ${buF}`;
  // 1. items out now (not period based)
  const out = await sql`select r.id, r.request_number, r.to_date, ${staffName} staff, ${buName} bu, i.name, i.size_label, l.issued_qty - l.returned_qty - l.lost_qty q, (l.issued_qty - l.returned_qty - l.lost_qty) * coalesce(l.unit_price, 0) v
    from item_request r join item_request_line l on l.request_id = r.id join item i on i.id = l.item_id
    where r.enterprise_id = ${E} and r.request_type = 'PASS' and r.status_code = 'ISSUED' and l.issued_qty - l.returned_qty - l.lost_qty > 0 ${buF}
    order by staff, r.to_date`;
  const byPerson = new Map<string, { staff: string; bu: string; q: number; v: number; overdue: boolean; passes: Set<string> }>();
  const byBu = new Map<string, { q: number; v: number; people: Set<string> }>();
  for (const o of out) {
    const p = byPerson.get(o.staff) ?? { staff: o.staff, bu: o.bu, q: 0, v: 0, overdue: false, passes: new Set<string>() };
    p.q += n(o.q); p.v += n(o.v); p.overdue ||= o.to_date < today; p.passes.add(o.request_number); byPerson.set(o.staff, p);
    const b = byBu.get(o.bu) ?? { q: 0, v: 0, people: new Set<string>() }; b.q += n(o.q); b.v += n(o.v); b.people.add(o.staff); byBu.set(o.bu, b);
  }
  // 2. overdue history: passes due in the period that came back late or are still out after their date
  const late = await sql`select r.id, r.request_number, ${staffName} staff, ${buName} bu, r.to_date, r.original_to_date, r.status_code, r.closed_at,
      (coalesce(r.closed_at::date, ${today}::date) - r.to_date) days_late
    from item_request r where r.enterprise_id = ${E} and r.request_type = 'PASS' and r.to_date between ${per.from} and ${per.to} ${buF}
      and r.status_code in ('ISSUED', 'RETURNED') and coalesce(r.closed_at::date, ${today}::date) > r.to_date
    order by days_late desc`;
  // 3. lost / damaged in the period
  const lost = await sql`select r.id, r.request_number, ${staffName} staff, i.name, i.size_label, l.lost_qty, l.return_condition, l.lost_qty * coalesce(l.unit_price, 0) v, r.closed_at
    from item_request r join item_request_line l on l.request_id = r.id join item i on i.id = l.item_id
    where r.enterprise_id = ${E} and r.request_type = 'PASS' and (l.lost_qty > 0 or l.return_condition = 'DAMAGED') ${buF}
      and exists (select 1 from item_request_history h where h.request_id = r.id and h.action like '%urrender%' and h.at::date between ${per.from} and ${per.to})
    order by v desc`;
  const lostValue = lost.reduce((t, l) => t + n(l.v), 0);
  // 4. most requested items in the period
  const top = await sql`select i.name, i.size_label, i.for_sale_flag, count(distinct r.id)::int requests, sum(l.quantity) requested, sum(l.issued_qty) issued,
      count(distinct r.person_id)::int people
    from item_request r join item_request_line l on l.request_id = r.id join item i on i.id = l.item_id
    where r.enterprise_id = ${E} and r.creation_date::date between ${per.from} and ${per.to} ${buF}
    group by i.id, i.name, i.size_label, i.for_sale_flag order by requested desc, requests desc limit 20`;

  return (
    <div className="max-w-7xl">
      <PageHeader title="Item Request Reports" subtitle={`${period}${bu ? ` · ${bus.find((b) => b.value === bu)?.label ?? ''}` : ''}`} actions={<PrintButton />} />
      <ItemRequestTabs u={u} at="reports" />
      <form className="card mb-4 flex flex-wrap gap-2 no-print">
        <PeriodFilter p={per} allMonths />
        <Select name="bu" options={bus} value={bu} empty="All business units" className="input w-auto" />
        <AutoSubmit />
      </form>
      <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[['Requests', tot.requests], ['Approved', tot.approved], ['Rejected', tot.rejected], ['Purchases paid', money(tot.income)], ['Items out now', qty(out.reduce((t, o) => t + n(o.q), 0))], ['Lost / damaged value', money(lostValue)]].map(([l, v]) => (
          <div key={l as string} className="card"><div className="text-xs font-semibold uppercase text-gray-500">{l}</div><div className="text-xl font-bold">{v}</div></div>))}
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto" data-report="by-person">
          <h2 className="h2">Items out now – by person</h2>
          <table className="tbl"><thead><tr><th>Staff</th><th>Business Unit</th><th>Passes</th><th className="text-right">Items</th><th className="text-right">Value</th></tr></thead>
            <tbody>{[...byPerson.values()].map((p) => <tr key={p.staff}><td>{p.staff} {p.overdue && <Badge color="red">overdue</Badge>}</td><td>{p.bu}</td><td className="text-xs">{[...p.passes].join(', ')}</td><td className="text-right">{qty(p.q)}</td><td className="text-right">{money(p.v)}</td></tr>)}</tbody></table>
          {!byPerson.size && <Empty>No items are out.</Empty>}
        </div>
        <div className="card overflow-x-auto" data-report="by-branch">
          <h2 className="h2">Items out now – by business unit</h2>
          <table className="tbl"><thead><tr><th>Business Unit</th><th className="text-right">Staff</th><th className="text-right">Items</th><th className="text-right">Value</th></tr></thead>
            <tbody>{[...byBu.entries()].map(([b, x]) => <tr key={b}><td>{b}</td><td className="text-right">{x.people.size}</td><td className="text-right">{qty(x.q)}</td><td className="text-right">{money(x.v)}</td></tr>)}</tbody></table>
          {!byBu.size && <Empty>No items are out.</Empty>}
        </div>
      </div>

      <div className="card mb-4 overflow-x-auto" data-report="overdue">
        <h2 className="h2">Overdue history <span className="text-sm font-normal text-slate-500">– passes due in {period} that came back late or are still out</span></h2>
        <table className="tbl"><thead><tr><th>Pass</th><th>Staff</th><th>Business Unit</th><th>Due</th><th>Returned</th><th className="text-right">Days late</th></tr></thead>
          <tbody>{late.map((r) => <tr key={r.id}><td><Link className="link" href={`/item-requests/${r.id}`}>{r.request_number}</Link></td><td>{r.staff}</td><td>{r.bu}</td>
            <td>{fmtDate(r.to_date)}{r.original_to_date && <div className="text-xs text-slate-500">extended from {fmtDate(r.original_to_date)}</div>}</td>
            <td>{r.status_code === 'ISSUED' ? <Badge color="red">still out</Badge> : fmtDate(r.closed_at.toISOString().slice(0, 10))}</td><td className="text-right font-semibold">{r.days_late}</td></tr>)}</tbody></table>
        {!late.length && <Empty>Nothing came back late.</Empty>}
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto" data-report="lost">
          <h2 className="h2">Lost / damaged <span className="text-sm font-normal text-slate-500">– surrendered in {period}</span></h2>
          <table className="tbl"><thead><tr><th>Pass</th><th>Staff</th><th>Item</th><th className="text-right">Lost</th><th>Returned as</th><th className="text-right">Value lost</th></tr></thead>
            <tbody>{lost.map((l, i) => <tr key={i}><td><Link className="link" href={`/item-requests/${l.id}`}>{l.request_number}</Link></td><td>{l.staff}</td><td>{l.name}{l.size_label ? ` ${l.size_label}` : ''}</td>
              <td className="text-right">{qty(l.lost_qty) === '0' ? '' : qty(l.lost_qty)}</td><td>{l.return_condition === 'DAMAGED' ? <Badge color="red">Damaged</Badge> : ''}</td><td className="text-right">{money(l.v)}</td></tr>)}</tbody>
            {lost.length > 0 && <tfoot><tr className="font-semibold"><td colSpan={5}>Total</td><td className="text-right">{money(lostValue)}</td></tr></tfoot>}</table>
          {!lost.length && <Empty>Nothing lost or damaged.</Empty>}
        </div>
        <div className="card overflow-x-auto" data-report="top">
          <h2 className="h2">Most requested items <span className="text-sm font-normal text-slate-500">– {period}</span></h2>
          <table className="tbl"><thead><tr><th>Item</th><th>Type</th><th className="text-right">Requests</th><th className="text-right">Staff</th><th className="text-right">Qty asked</th><th className="text-right">Qty given</th></tr></thead>
            <tbody>{top.map((t, i) => <tr key={i}><td>{t.name}{t.size_label ? ` ${t.size_label}` : ''}</td><td>{t.for_sale_flag === 'Y' ? <Badge color="blue">Purchase</Badge> : <Badge color="purple">Pass</Badge>}</td>
              <td className="text-right">{t.requests}</td><td className="text-right">{t.people}</td><td className="text-right">{qty(t.requested)}</td><td className="text-right">{qty(t.issued)}</td></tr>)}</tbody></table>
          {!top.length && <Empty>No requests in this period.</Empty>}
        </div>
      </div>
      <p className="muted">Purchases: {money(tot.income)} paid by staff (income in Finance){tot.free_n ? ` · ${tot.free_n} given free for internal use` : ''}.</p>
    </div>
  );
}
