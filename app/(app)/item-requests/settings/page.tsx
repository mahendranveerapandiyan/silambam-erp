import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate } from '@/lib/util';
import { PageHeader, Flash, Field, type SP } from '@/components/ui';
import { ItemRequestTabs } from '@/components/ItemRequestTabs';
import { saveItemSettings, runItemReminders } from '../actions';

/** Item Request administration: reminders, limits, who approves / hands over. */
export default async function ItemRequestSettings({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ITEM_REQUEST_SETUP_PRV');
  const write = can(u, 'CD_ITEM_REQUEST_SETUP_PRV', 'WRITE');
  const [e] = await sql`select item_reminder_days, item_overdue_reminder_flag, item_max_pass_days, item_purchase_charge from enterprise where id = ${u.enterpriseId}`;
  const incharges = await sql`select r.start_date, r.end_date, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = r.person_id order by effective_start_date desc limit 1) n
    from area_of_responsibility r where r.enterprise_id = ${u.enterpriseId} and r.aor_type_code = 'ITEM_INCHARGE' and current_date between r.start_date and r.end_date`;
  const rules = await sql`select id, process_code, name, active_flag from approval_rule where enterprise_id = ${u.enterpriseId} and process_code in ('ITEM_PURCHASE', 'ITEM_PASS') order by process_code, priority`;
  const nonSale = await sql`select count(*)::int n from item where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' and for_sale_flag = 'N'`;
  return (
    <div className="max-w-4xl">
      <PageHeader title="Item Request Settings" />
      <ItemRequestTabs u={u} at="settings" />
      <Flash sp={await searchParams} />
      <form action={saveItemSettings} className="card mb-4 space-y-3">
        <h2 className="h2">Item Pass Reminders</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Remind the staff member *" help="Days before the To date">
            <select name="item_reminder_days" defaultValue={String(e.item_reminder_days)} className="input" disabled={!write}>
              {[0, 1, 2, 3, 4, 5, 7].map((d) => <option key={d} value={d}>{d === 0 ? 'On the due date' : `${d} day(s) before`}</option>)}
            </select></Field>
          <Field label="Longest Item Pass" help="Days; empty = no limit"><input name="item_max_pass_days" type="number" min={1} defaultValue={e.item_max_pass_days ?? ''} className="input" disabled={!write} /></Field>
          <label className="flex items-start gap-2 pt-6 text-sm"><input type="checkbox" name="item_overdue_reminder_flag" value="Y" defaultChecked={e.item_overdue_reminder_flag === 'Y'} disabled={!write} className="mt-1" />
            <span>Daily overdue reminders<span className="block text-xs text-slate-500">After the To date the staff member and the item desk are reminded every day until the items are surrendered.</span></span></label>
        </div>
        <h2 className="h2 pt-2">Internal Purchases</h2>
        <Field label="At hand-over, by default" help="The item desk can still choose for each request" className="max-w-md">
          <select name="item_purchase_charge" defaultValue={e.item_purchase_charge} className="input" disabled={!write}><option value="PAID">The staff member pays – recorded as income in Finance</option><option value="FREE">Free – internal use, no charge</option></select></Field>
        {write && <button className="btn btn-primary">Save</button>}
      </form>
      {write && <form action={runItemReminders} className="card mb-4 flex flex-wrap items-center gap-3"><span className="text-sm text-slate-600">Reminders are checked automatically while the app is in use. To send any that are due right now:</span><button className="btn">Send due reminders now</button></form>}
      <div className="card mb-4 text-sm">
        <h2 className="h2">Who approves and hands over</h2>
        <p className="mb-2">Approval follows <b>Configuration › Approval Rules</b> ({rules.map((r, i) => <span key={r.id}>{i ? ', ' : ''}<Link className="link" href={`/config/approval-rules/${r.id}`}>{r.name}</Link> ({r.process_code === 'ITEM_PASS' ? 'Item Pass' : 'Internal Purchase'}{r.active_flag === 'Y' ? '' : ', inactive'})</span>)}). When a rule finds nobody to approve, an Administrator approves.</p>
        <p className="mb-1">Item / Store Incharges (staff responsibility – set on the staff profile › Responsibilities) approve by default, are told when a request is approved, and run the Item Desk:</p>
        {incharges.length ? <ul className="list-disc pl-5">{incharges.map((i, k) => <li key={k}>{i.n} <span className="text-slate-500">from {fmtDate(i.start_date)}</span></li>)}</ul> : <p className="text-amber-800">Nobody holds the Item / Store Incharge responsibility yet – Administrators approve, and users whose role has the Item Desk privilege hand over.</p>}
      </div>
      <div className="card text-sm"><h2 className="h2">Items</h2><p>{nonSale[0].n} active item(s) are <b>not for sale</b> (Item Pass). Mark items in <Link className="link" href="/inventory">Inventory › Items &amp; Stock</Link> – the “For Sale” column.</p></div>
    </div>
  );
}
