import 'server-only';
import { sql, type Tx, type Row } from './db';
import type { SessionUser } from './auth';
import { submitRequest } from './approvals';
import { notify } from './notifications';
import { todayISO, addDays, fmtDate } from './util';

/*
 * Item Requests – staff ask for inventory items.
 *  PURCHASE (Internal Purchase Request): items marked "for sale". Approved → handed over → closed.
 *  PASS (Item Pass): items not for sale, lent from / to a date. Approved → handed over → reminder
 *    before the due date (Item Request Settings) → surrendered to the item incharge → back in stock.
 *  Approval runs through Configuration › Approval Rules (processes ITEM_PURCHASE / ITEM_PASS).
 */

export type ReqType = 'PURCHASE' | 'PASS';
export const TYPE_LABEL: Record<ReqType, string> = { PURCHASE: 'Internal Purchase Request', PASS: 'Item Pass' };
export const STATUS_COLOR: Record<string, string> = { PENDING: 'amber', APPROVED: 'blue', REJECTED: 'red', CANCELLED: 'gray', ISSUED: 'purple', RETURNED: 'green', CLOSED: 'green' };

export const history = (tx: Tx | typeof sql, id: string | number, action: string, by: string | null, comments: string | null = null) =>
  tx`insert into item_request_history (request_id, action, by_user, comments) values (${id}, ${action}, ${by}, ${comments})`;

/** Stock on hand of items at a business unit. */
export async function stockAt(db: Tx | typeof sql, businessUnitId: string, itemIds: string[]) {
  if (!itemIds.length) return new Map<string, number>();
  const rows = await db`select item_id, coalesce(sum(quantity), 0) q from stock_txn where business_unit_id = ${businessUnitId} and item_id in ${db(itemIds)} group by item_id`;
  return new Map(rows.map((r) => [String(r.item_id), Number(r.q)]));
}

/** The staff member's placement today (their business unit is where stock comes from). */
export async function staffPlacement(personId: string | number) {
  const today = todayISO();
  const [a] = await sql`select af.business_unit_id, af.branch_id from assignment a
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STAFF'`;
  return a ?? null;
}

async function nextNumber(tx: Tx, enterpriseId: string) {
  const [r] = await tx`select coalesce(max(nullif(regexp_replace(request_number, '\\D', '', 'g'), '')::int), 0) + 1 n from item_request where enterprise_id = ${enterpriseId}`;
  return `IRQ-${String(r.n).padStart(4, '0')}`;
}

/** Users who run the item desk: Item / Store Incharges, else users whose role has the desk privilege. */
export async function deskUsers(db: Tx | typeof sql, enterpriseId: string) {
  const aor = await db`select distinct ua.id from area_of_responsibility r join user_account ua on ua.person_id = r.person_id and ua.active_flag = 'Y'
    where r.enterprise_id = ${enterpriseId} and r.aor_type_code = 'ITEM_INCHARGE' and current_date between r.start_date and r.end_date`;
  if (aor.length) return aor.map((r) => String(r.id));
  return (await db`select distinct ua.id from user_account ua join user_role ur on ur.user_id = ua.id
    join role_privilege rp on rp.role_code = ur.role_code and rp.privilege_code = 'CD_ITEM_ISSUE_PRV'
    where ua.enterprise_id = ${enterpriseId} and ua.active_flag = 'Y'`).map((r) => String(r.id));
}

/** Logins of the staff member who asked. */
async function staffUsers(db: Tx | typeof sql, r: Row) {
  const ids = (await db`select id from user_account where person_id = ${r.person_id} and active_flag = 'Y'`).map((x) => String(x.id));
  return ids.length ? ids : r.requested_by_user_id ? [String(r.requested_by_user_id)] : [];
}

const lineText = async (db: Tx | typeof sql, requestId: string | number) =>
  (await db`select i.name, i.size_label, l.quantity from item_request_line l join item i on i.id = l.item_id where l.request_id = ${requestId} order by l.id`)
    .map((l) => `${l.name}${l.size_label ? ` ${l.size_label}` : ''} × ${Number(l.quantity)}`).join(', ');

/**
 * Submit a request. Lines are split by item kind: items for sale make an Internal Purchase Request,
 * items not for sale an Item Pass (from / to dates required). Returns the created requests.
 */
export async function submitItemRequests(u: SessionUser, p: { lines: { itemId: string; qty: number }[]; reason: string; from?: string | null; to?: string | null }) {
  if (!u.personId) throw new Error('Your login is not linked to a staff record, so you cannot request items.');
  const place = await staffPlacement(u.personId);
  if (!place) throw new Error('You have no active staff assignment today.');
  if (!p.reason?.trim()) throw new Error('Reason is required');
  const lines = p.lines.filter((l) => l.itemId);
  if (!lines.length) throw new Error('Add at least one item');
  if (lines.some((l) => !(l.qty > 0))) throw new Error('Every item needs a quantity of 1 or more');
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new Error('The same item is listed twice – put the total quantity on one line');
  const items = await sql`select id, name, size_label, for_sale_flag, unit_price, active_flag from item where enterprise_id = ${u.enterpriseId} and id in ${sql(lines.map((l) => l.itemId))}`;
  if (items.length !== lines.length || items.some((i) => i.active_flag !== 'Y')) throw new Error('An item is not available any more – refresh the page');
  const byId = new Map(items.map((i) => [String(i.id), i]));
  const groups: Record<ReqType, typeof lines> = { PURCHASE: [], PASS: [] };
  for (const l of lines) groups[byId.get(l.itemId)!.for_sale_flag === 'Y' ? 'PURCHASE' : 'PASS'].push(l);
  const [ent] = await sql`select item_max_pass_days from enterprise where id = ${u.enterpriseId}`;
  if (groups.PASS.length) {
    if (!p.from || !p.to) throw new Error('From and To dates are required for Item Pass items (items not for sale)');
    if (p.to < p.from) throw new Error('To date cannot be before From date');
    if (p.from < todayISO()) throw new Error('From date cannot be in the past');
    const days = (Date.parse(p.to) - Date.parse(p.from)) / 86400000 + 1;
    if (ent?.item_max_pass_days && days > ent.item_max_pass_days) throw new Error(`An Item Pass can be for at most ${ent.item_max_pass_days} day(s) (Item Request Settings)`);
  }
  const made: { id: string; number: string; type: ReqType; status: string }[] = [];
  await sql.begin(async (tx) => {
    for (const type of ['PURCHASE', 'PASS'] as ReqType[]) {
      const ls = groups[type];
      if (!ls.length) continue;
      const number = await nextNumber(tx, u.enterpriseId);
      const [r] = await tx`insert into item_request ${tx({
        enterprise_id: u.enterpriseId, request_number: number, request_type: type, person_id: u.personId, requested_by_user_id: u.id,
        business_unit_id: place.business_unit_id, reason: p.reason.trim(), from_date: type === 'PASS' ? p.from : null, to_date: type === 'PASS' ? p.to : null,
        created_by: u.username, last_updated_by: u.username,
      })} returning id`;
      for (const l of ls) await tx`insert into item_request_line (request_id, item_id, quantity, unit_price) values (${r.id}, ${l.itemId}, ${l.qty}, ${byId.get(l.itemId)!.unit_price})`;
      await history(tx, r.id, 'Submitted', u.username, p.reason.trim());
      const what = await lineText(tx, r.id);
      const sub = await submitRequest(tx, u, {
        process: type === 'PASS' ? 'ITEM_PASS' : 'ITEM_PURCHASE', title: `${TYPE_LABEL[type]} ${number} – ${u.displayName}`,
        summary: `${what}${type === 'PASS' ? ` · ${fmtDate(p.from!)} to ${fmtDate(p.to!)}` : ''} · ${p.reason.trim()}`,
        refTable: 'item_request', refId: String(r.id), facts: { BUSINESS_UNIT: place.business_unit_id, BRANCH: place.branch_id },
      });
      let status = 'PENDING';
      if (sub) await tx`update item_request set approval_request_id = ${sub.id} where id = ${r.id}`;
      // approved at once (a "No approval required" rule, or the rule approved immediately)
      if (!sub) { await markApproved(tx, String(r.id), 'SYSTEM', 'No approval required by the approval rule'); status = 'APPROVED'; }
      else if (sub.status === 'APPROVED') status = 'APPROVED';
      made.push({ id: String(r.id), number, type, status });
    }
  });
  return made;
}

/** Approval finished: ready to hand over; the item desk is told. */
export async function markApproved(tx: Tx, id: string, actor: string, comments: string | null = null) {
  const [r] = await tx`update item_request set status_code = 'APPROVED', decided_by = ${actor}, decided_at = now(), decision_comments = ${comments}, last_update_date = now()
    where id = ${id} and status_code = 'PENDING' returning *`;
  if (!r) return null;
  await history(tx, id, 'Approved', actor, comments);
  const who = await tx`select trim(concat_ws(' ', first_name, last_name)) n from person_f where id = ${r.person_id} order by effective_start_date desc limit 1`;
  await notify(tx, r.enterprise_id, await deskUsers(tx, r.enterprise_id), {
    category: 'INFO', title: `Approved – hand over ${r.request_number}`, body: `${TYPE_LABEL[r.request_type as ReqType]} of ${who[0]?.n ?? 'a staff member'}: ${await lineText(tx, id)}`,
    link: `/item-requests/${id}`, actor,
  });
  if (actor === 'SYSTEM') await notify(tx, r.enterprise_id, await staffUsers(tx, r), { category: 'INFO', title: `${r.request_number} approved`, body: 'Collect the items from the item / store incharge.', link: `/item-requests/${id}`, actor });
  return r;
}

/** Hand the approved items over: stock goes out of the staff member's business unit. */
export async function handOver(u: SessionUser, id: string, remarks: string | null) {
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from item_request where id = ${id} and enterprise_id = ${u.enterpriseId} for update`;
    if (!r) throw new Error('Request not found');
    if (r.status_code !== 'APPROVED') throw new Error(`Only approved requests can be handed over (this one is ${String(r.status_code).toLowerCase()}).`);
    const lines = await tx`select l.*, i.name, i.size_label from item_request_line l join item i on i.id = l.item_id where l.request_id = ${id} order by l.id`;
    const stock = await stockAt(tx, r.business_unit_id, lines.map((l) => String(l.item_id)));
    const short = lines.filter((l) => (stock.get(String(l.item_id)) ?? 0) < Number(l.quantity));
    if (short.length) throw new Error(`Not enough stock at this branch: ${short.map((l) => `${l.name}${l.size_label ? ` ${l.size_label}` : ''} (need ${Number(l.quantity)}, have ${stock.get(String(l.item_id)) ?? 0})`).join(', ')}. Add a Stock Receipt first.`);
    const type = r.request_type as ReqType;
    for (const l of lines) {
      await tx`insert into stock_txn ${tx({ item_id: l.item_id, business_unit_id: r.business_unit_id, txn_date: todayISO(), txn_type_code: type === 'PASS' ? 'PASS_ISSUE' : 'INTERNAL_ISSUE',
        quantity: -Number(l.quantity), unit_price: l.unit_price, person_id: r.person_id, item_request_id: id, reference: r.request_number, remarks, created_by: u.username })}`;
      await tx`update item_request_line set issued_qty = quantity where id = ${l.id}`;
    }
    const status = type === 'PASS' ? 'ISSUED' : 'CLOSED';
    await tx`update item_request set status_code = ${status}, issued_by = ${u.username}, issued_at = now(), ${type === 'PURCHASE' ? tx`closed_by = ${u.username}, closed_at = now(),` : tx``}
      last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    await history(tx, id, 'Handed over', u.username, remarks);
    await notify(tx, u.enterpriseId, (await staffUsers(tx, r)).filter((x) => x !== String(u.id)), {
      category: 'INFO', title: `${r.request_number}: items handed over to you`,
      body: type === 'PASS' ? `Surrender them to the item incharge by ${fmtDate(r.to_date)}.` : 'Internal purchase completed.', link: `/item-requests/${id}`, actor: u.displayName,
    });
    return { number: r.request_number as string, type };
  });
}

/** Items of an Item Pass come back (all or part); lost / damaged ones are written off. */
export async function surrender(u: SessionUser, id: string, qty: Record<string, { back: number; lost: number }>, remarks: string | null) {
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from item_request where id = ${id} and enterprise_id = ${u.enterpriseId} for update`;
    if (!r) throw new Error('Request not found');
    if (r.request_type !== 'PASS' || r.status_code !== 'ISSUED') throw new Error('Only handed-over Item Passes can be surrendered.');
    const lines = await tx`select l.*, i.name from item_request_line l join item i on i.id = l.item_id where l.request_id = ${id} order by l.id`;
    let any = false;
    for (const l of lines) {
      const q = qty[String(l.id)] ?? { back: 0, lost: 0 };
      const open = Number(l.issued_qty) - Number(l.returned_qty) - Number(l.lost_qty);
      if (q.back < 0 || q.lost < 0) throw new Error('Quantities cannot be negative');
      if (q.back + q.lost > open + 0.001) throw new Error(`${l.name}: only ${open} still with the staff member`);
      if (q.back > 0) await tx`insert into stock_txn ${tx({ item_id: l.item_id, business_unit_id: r.business_unit_id, txn_date: todayISO(), txn_type_code: 'PASS_RETURN',
        quantity: q.back, person_id: r.person_id, item_request_id: id, reference: r.request_number, remarks, created_by: u.username })}`;
      if (q.back || q.lost) { any = true; await tx`update item_request_line set returned_qty = returned_qty + ${q.back}, lost_qty = lost_qty + ${q.lost} where id = ${l.id}`; }
    }
    if (!any) throw new Error('Enter the quantity surrendered (or lost / damaged) for at least one item');
    const [left] = await tx`select coalesce(sum(issued_qty - returned_qty - lost_qty), 0) q from item_request_line where request_id = ${id}`;
    const done = Number(left.q) <= 0.001;
    if (done) await tx`update item_request set status_code = 'RETURNED', closed_by = ${u.username}, closed_at = now(), last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    const summary = lines.map((l) => { const q = qty[String(l.id)]; return q && (q.back || q.lost) ? `${l.name}: ${q.back} back${q.lost ? `, ${q.lost} lost/damaged` : ''}` : null; }).filter(Boolean).join('; ');
    await history(tx, id, done ? 'Surrendered – closed' : 'Partly surrendered', u.username, [summary, remarks].filter(Boolean).join(' · '));
    await notify(tx, u.enterpriseId, (await staffUsers(tx, r)).filter((x) => x !== String(u.id)), {
      category: 'INFO', title: `${r.request_number}: ${done ? 'all items surrendered – closed' : 'items partly surrendered'}`, body: summary, link: `/item-requests/${id}`, actor: u.displayName,
    });
    return { done, number: r.request_number as string };
  });
}

/**
 * Due-date reminders for Item Passes: once, N days before the To date (Item Request Settings),
 * and – when switched on – every day after it while items are still out (the item desk is told too).
 */
export async function sendItemReminders(enterpriseId?: string) {
  const today = todayISO();
  let sent = 0;
  const due = await sql`select r.*, e.item_reminder_days from item_request r join enterprise e on e.id = r.enterprise_id
    where r.request_type = 'PASS' and r.status_code = 'ISSUED' and r.reminder_sent_on is null and r.to_date >= ${today}
      and r.to_date - ${today}::date <= e.item_reminder_days ${enterpriseId ? sql`and r.enterprise_id = ${enterpriseId}` : sql``}`;
  for (const r of due) {
    const days = (Date.parse(r.to_date) - Date.parse(today)) / 86400000;
    sent += await notify(sql, r.enterprise_id, await staffUsers(sql, r), {
      category: 'INFO', title: `Reminder: surrender ${r.request_number} ${days === 0 ? 'today' : `in ${days} day(s)`}`,
      body: `${await lineText(sql, r.id)} – due back on ${fmtDate(r.to_date)}. Hand them to the item / store incharge.`, link: `/item-requests/${r.id}`, actor: 'System',
    });
    await sql`update item_request set reminder_sent_on = ${today} where id = ${r.id}`;
    await history(sql, r.id, 'Due-date reminder sent', 'SYSTEM');
  }
  const late = await sql`select r.* from item_request r join enterprise e on e.id = r.enterprise_id
    where r.request_type = 'PASS' and r.status_code = 'ISSUED' and r.to_date < ${today} and e.item_overdue_reminder_flag = 'Y'
      and (r.overdue_reminder_on is null or r.overdue_reminder_on < ${today}) ${enterpriseId ? sql`and r.enterprise_id = ${enterpriseId}` : sql``}`;
  for (const r of late) {
    const days = (Date.parse(today) - Date.parse(r.to_date)) / 86400000;
    const body = `${await lineText(sql, r.id)} – was due on ${fmtDate(r.to_date)} (${days} day(s) overdue).`;
    sent += await notify(sql, r.enterprise_id, await staffUsers(sql, r), { category: 'INFO', title: `Overdue: surrender ${r.request_number}`, body, link: `/item-requests/${r.id}`, actor: 'System' });
    sent += await notify(sql, r.enterprise_id, await deskUsers(sql, r.enterprise_id), { category: 'INFO', title: `Overdue Item Pass ${r.request_number}`, body, link: `/item-requests/${r.id}`, actor: 'System' });
    await sql`update item_request set overdue_reminder_on = ${today} where id = ${r.id}`;
  }
  return { due: due.length, overdue: late.length, sent };
}

let lastRun = 0;
/** Called on page loads: runs the reminders at most every 15 minutes (no separate scheduler needed). */
export async function maybeSendItemReminders() {
  if (Date.now() - lastRun < 15 * 60 * 1000) return;
  lastRun = Date.now();
  try { await sendItemReminders(); } catch (e) { console.error('Item reminders failed', e); }
}

export const daysLeft = (to: string) => (Date.parse(to) - Date.parse(todayISO())) / 86400000;
export { addDays };
