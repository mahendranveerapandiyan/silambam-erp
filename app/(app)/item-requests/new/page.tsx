import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { todayISO } from '@/lib/util';
import { staffPlacement, stockAt } from '@/lib/itemRequests';
import { PageHeader, Flash, Field, Back, type SP } from '@/components/ui';
import { ItemRequestTabs } from '@/components/ItemRequestTabs';
import { ItemLines } from '@/components/ItemLines';
import { createItemRequest } from '../actions';

export default async function NewItemRequest({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV', 'WRITE');
  const place = u.personId ? await staffPlacement(u.personId) : null;
  const items = await sql`select id, code, name, size_label, for_sale_flag from item where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name, size_label`;
  const stock = place ? await stockAt(sql, String(place.business_unit_id), items.map((i) => String(i.id))) : new Map<string, number>();
  const [bu] = place ? await sql`select name from business_unit_f where id = ${place.business_unit_id} order by effective_start_date desc limit 1` : [];
  const [ent] = await sql`select item_max_pass_days from enterprise where id = ${u.enterpriseId}`;
  const opts = items.map((i) => ({ value: String(i.id), label: `${i.name}${i.size_label ? ` – ${i.size_label}` : ''} (${i.code})`, forSale: i.for_sale_flag === 'Y', stock: stock.get(String(i.id)) ?? 0 }));
  const today = todayISO();
  return (
    <div className="max-w-5xl">
      <PageHeader title="New Item Request" subtitle={place ? <>Items come from the store of <b>{bu?.name}</b>. Several items can go on one request.</> : undefined} />
      <ItemRequestTabs u={u} at="new" />
      <Flash sp={await searchParams} />
      {!place ? <div className="card border-amber-300 bg-amber-50 text-sm">Your login is not linked to an active staff record, so you cannot request items.</div> : (
        <form action={createItemRequest} className="card space-y-4">
          <Back to="/item-requests/new" />
          <ItemLines items={opts} today={today} maxDays={ent?.item_max_pass_days ?? null} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Reason *" className="sm:col-span-3"><textarea name="reason" required rows={2} className="input" placeholder="e.g. District tournament practice for the Kids Batch" /></Field>
            <AdditionalFields enterpriseId={u.enterpriseId} context="ITEM_REQUEST" dateField="from_date" />
          </div>
          <RequiredMarks enterpriseId={u.enterpriseId} page="ITEM_REQUEST" />
          <button className="btn btn-primary">Submit Request</button>
        </form>
      )}
    </div>
  );
}
