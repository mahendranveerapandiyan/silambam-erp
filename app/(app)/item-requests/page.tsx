import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { itemRequestRows } from '@/lib/itemRequestQueries';
import { PageHeader, Flash, type SP } from '@/components/ui';
import { ItemRequestTabs } from '@/components/ItemRequestTabs';
import { ItemRequestTable } from '@/components/ItemRequestTable';

/** The staff member's own item requests. */
export default async function MyItemRequests({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV');
  const rows = await itemRequestRows(sql`r.enterprise_id = ${u.enterpriseId} and (r.requested_by_user_id = ${u.id} or r.person_id = ${u.personId ?? 0})`);
  const out = rows.filter((r) => r.request_type === 'PASS' && r.status_code === 'ISSUED');
  return (
    <div className="max-w-6xl">
      <PageHeader title="Item Requests" subtitle="Ask for items from the inventory: items for sale are an Internal Purchase Request, items not for sale are lent to you on an Item Pass."
        actions={can(u, 'CD_ITEM_REQUEST_PRV', 'WRITE') ? <Link href="/item-requests/new" className="btn btn-primary">New Request</Link> : null} />
      <ItemRequestTabs u={u} at="mine" />
      <Flash sp={await searchParams} />
      {out.length > 0 && <div className="card mb-4 border-purple-300 bg-purple-50 text-sm">You have <b>{out.length}</b> Item Pass(es) with items to surrender: {out.map((r) => `${r.request_number} (due ${r.to_date})`).join(', ')}.</div>}
      <div className="card"><ItemRequestTable rows={rows} /></div>
    </div>
  );
}
