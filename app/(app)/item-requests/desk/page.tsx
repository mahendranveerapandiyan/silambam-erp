import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { todayISO } from '@/lib/util';
import { itemRequestRows } from '@/lib/itemRequestQueries';
import { PageHeader, Flash, type SP, s } from '@/components/ui';
import { ItemRequestTabs } from '@/components/ItemRequestTabs';
import { ItemRequestTable } from '@/components/ItemRequestTable';
import Link from 'next/link';

/** Item / Store Incharge desk: approved requests to hand over, passes still out, overdue ones. */
export default async function ItemDesk({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ITEM_ISSUE_PRV');
  const sp = await searchParams;
  const E = u.enterpriseId, today = todayISO();
  const view = s(sp.view) ?? 'todo';
  const counts = (await sql`select
      count(*) filter (where status_code = 'APPROVED')::int todo,
      count(*) filter (where status_code = 'ISSUED' and request_type = 'PASS')::int out,
      count(*) filter (where status_code = 'ISSUED' and request_type = 'PASS' and to_date < ${today})::int overdue,
      count(*) filter (where status_code = 'PENDING')::int pending
    from item_request where enterprise_id = ${E}`)[0];
  const where = view === 'out' ? sql`r.enterprise_id = ${E} and r.status_code = 'ISSUED' and r.request_type = 'PASS'`
    : view === 'overdue' ? sql`r.enterprise_id = ${E} and r.status_code = 'ISSUED' and r.request_type = 'PASS' and r.to_date < ${today}`
    : view === 'pending' ? sql`r.enterprise_id = ${E} and r.status_code = 'PENDING'`
    : view === 'all' ? sql`r.enterprise_id = ${E}`
    : sql`r.enterprise_id = ${E} and r.status_code = 'APPROVED'`;
  const rows = await itemRequestRows(where);
  if (view === 'out' || view === 'overdue') rows.sort((a, b) => String(a.to_date).localeCompare(String(b.to_date)));
  const tabs: [string, string, number | null][] = [['todo', 'To hand over', counts.todo], ['out', 'Items out (passes)', counts.out], ['overdue', 'Overdue', counts.overdue], ['pending', 'Waiting for approval', counts.pending], ['all', 'All', null]];
  return (
    <div className="max-w-7xl">
      <PageHeader title="Item Desk" subtitle="Hand over approved requests and take back Item Pass items." />
      <ItemRequestTabs u={u} at="desk" />
      <Flash sp={sp} />
      <div className="mb-3 flex flex-wrap gap-2">
        {tabs.map(([k, l, n]) => <Link key={k} href={`/item-requests/desk?view=${k}`} className={`rounded-full border px-3 py-1 text-sm ${view === k ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'} ${k === 'overdue' && n ? 'text-red-700' : ''}`}>{l}{n !== null ? ` (${n})` : ''}</Link>)}
      </div>
      <div className="card"><ItemRequestTable rows={rows} staff /></div>
    </div>
  );
}
