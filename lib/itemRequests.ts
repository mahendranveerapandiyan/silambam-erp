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
export async function submitItemRequests(u: SessionUser, p: { lines: { itemId: string; qty: number }[]; reason: string; from?: string | null; to?: string | null; attributes?: Record<string, unknown> }) {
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
        attributes: (p.attributes ?? {}) as any, created_by: u.username, last_updated_by: u.username,
      })} returning id`;
      for (const l of ls) await tx`insert into item_request_line (request_id, item_id, quantity, unit_price) values (${r.id}, ${l.itemId}, ${l.qty}, ${byId.get(l.itemId)!.unit_price})`;
      // the stock is held for this request straight away (released if it is rejected or cancelled)
      await holdStock(tx, { id: String(r.id), number, enterpriseId: u.enterpriseId, buId: String(place.business_unit_id), personId: String(u.personId), by: u.username, actor: u.displayName });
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

/** Fields of an item request for the notification messages. */
async function itemVars(db: Tx | typeof sql, r: Row) {
  const [who] = await db`select trim(concat_ws(' ', first_name, last_name)) n from person_f where id = ${r.person_id} order by effective_start_date desc limit 1`;
  return { request_number: r.request_number, request_type: TYPE_LABEL[r.request_type as ReqType], staff_name: who?.n ?? 'a staff member', items: await lineText(db, String(r.id)), to_date: r.to_date ? fmtDate(r.to_date) : null };
}

/** Approval finished: ready to hand over; the item desk is told. */
export async function markApproved(tx: Tx, id: string, actor: string, comments: string | null = null) {
  const [r] = await tx`update item_request set status_code = 'APPROVED', decided_by = ${actor}, decided_at = now(), decision_comments = ${comments}, last_update_date = now()
    where id = ${id} and status_code = 'PENDING' returning *`;
  if (!r) return null;
  await history(tx, id, 'Approved', actor, comments);
  const vars = await itemVars(tx, r);
  await notify(tx, r.enterprise_id, await deskUsers(tx, r.enterprise_id), { category: 'INFO', code: 'ITEM_APPROVED_DESK', vars, link: `/item-requests/${id}`, actor });
  if (actor === 'SYSTEM') await notify(tx, r.enterprise_id, await staffUsers(tx, r), { category: 'INFO', code: 'ITEM_APPROVED_STAFF', vars, link: `/item-requests/${id}`, actor });
  return r;
}

export type HandOverInput = { remarks: string | null; conditions: Record<string, string>; photo?: { mime: string; data: Buffer } | null; charge?: 'PAID' | 'FREE'; paymentMode?: string | null };

/** Hand the approved items over: stock goes out of the staff member's business unit. Internal purchases are paid (income) or free. */
export async function handOver(u: SessionUser, id: string, inp: HandOverInput) {
  const remarks = inp.remarks;
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from item_request where id = ${id} and enterprise_id = ${u.enterpriseId} for update`;
    if (!r) throw new Error('Request not found');
    if (r.status_code !== 'APPROVED') throw new Error(`Only approved requests can be handed over (this one is ${String(r.status_code).toLowerCase()}).`);
    const lines = await tx`select l.*, i.name, i.size_label from item_request_line l join item i on i.id = l.item_id where l.request_id = ${id} order by l.id`;
    const stock = await stockAt(tx, r.business_unit_id, lines.map((l) => String(l.item_id)));
    // stock already held since the request was raised – the hold becomes the issue; older requests take it now
    const held = (await tx`select count(*)::int n from stock_txn where item_request_id = ${id} and txn_type_code = 'REQUEST_HOLD'`)[0].n > 0;
    const short = held ? [] : lines.filter((l) => (stock.get(String(l.item_id)) ?? 0) < Number(l.quantity));
    if (short.length) throw new Error(`Not enough stock at this branch: ${short.map((l) => `${l.name}${l.size_label ? ` ${l.size_label}` : ''} (need ${Number(l.quantity)}, have ${stock.get(String(l.item_id)) ?? 0})`).join(', ')}. Add a Stock Receipt first.`);
    const type = r.request_type as ReqType;
    // internal purchase: paid now (income in Finance) or free (internal use)
    let finId: string | null = null, amount = 0;
    const charge = type === 'PURCHASE' ? (inp.charge === 'FREE' ? 'FREE' : 'PAID') : null;
    if (charge === 'PAID') {
      amount = lines.reduce((t, l) => t + Number(l.unit_price ?? 0) * Number(l.quantity), 0);
      if (!inp.paymentMode) throw new Error('Choose how the staff member paid');
      const [who] = await tx`select trim(concat_ws(' ', first_name, last_name)) n from person_f where id = ${r.person_id} order by effective_start_date desc limit 1`;
      if (amount > 0) finId = String((await tx`insert into finance_txn ${tx({ enterprise_id: u.enterpriseId, business_unit_id: r.business_unit_id, txn_date: todayISO(), txn_kind: 'INCOME',
        category_code: 'INVENTORY_SALE', amount, payment_mode_code: inp.paymentMode, description: `Internal purchase ${r.request_number} – ${who?.n ?? ''}: ${lines.map((l) => `${l.name} × ${Number(l.quantity)}`).join(', ')}`,
        reference: r.request_number, created_by: u.username })} returning id`)[0].id);
    }
    if (held) await tx`update stock_txn set txn_type_code = ${type === 'PASS' ? 'PASS_ISSUE' : 'INTERNAL_ISSUE'}, txn_date = ${todayISO()}, remarks = ${remarks}, finance_txn_id = ${finId}
      where item_request_id = ${id} and txn_type_code = 'REQUEST_HOLD'`;
    for (const l of lines) {
      if (!held) await tx`insert into stock_txn ${tx({ item_id: l.item_id, business_unit_id: r.business_unit_id, txn_date: todayISO(), txn_type_code: type === 'PASS' ? 'PASS_ISSUE' : 'INTERNAL_ISSUE',
        quantity: -Number(l.quantity), unit_price: l.unit_price, person_id: r.person_id, item_request_id: id, reference: r.request_number, remarks, finance_txn_id: finId, created_by: u.username })}`;
      await tx`update item_request_line set issued_qty = quantity, issue_condition = ${inp.conditions[String(l.id)] ?? null} where id = ${l.id}`;
    }
    if (inp.photo) await tx`insert into item_request_photo (request_id, stage, mime, data, created_by) values (${id}, 'HANDOVER', ${inp.photo.mime}, ${inp.photo.data}, ${u.username})`;
    if (charge) await tx`update item_request set charge_mode = ${charge}, charged_amount = ${charge === 'PAID' ? amount : 0}, payment_mode_code = ${inp.paymentMode ?? null}, finance_txn_id = ${finId} where id = ${id}`;
    if (!held) await alertLowStock(tx, u.enterpriseId, String(r.business_unit_id), lines.map((l) => ({ itemId: String(l.item_id), before: stock.get(String(l.item_id)) ?? 0 })), u.displayName);
    const status = type === 'PASS' ? 'ISSUED' : 'CLOSED';
    await tx`update item_request set status_code = ${status}, issued_by = ${u.username}, issued_at = now(), ${type === 'PURCHASE' ? tx`closed_by = ${u.username}, closed_at = now(),` : tx``}
      last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    const conds = lines.map((l) => inp.conditions[String(l.id)] ? `${l.name}: ${inp.conditions[String(l.id)].toLowerCase()}` : null).filter(Boolean).join(', ');
    await history(tx, id, 'Handed over', u.username, [charge === 'PAID' ? `Paid ₹${amount} (${inp.paymentMode})` : charge === 'FREE' ? 'Free – internal use' : null, conds && `Condition: ${conds}`, remarks].filter(Boolean).join(' · ') || null);
    await notify(tx, u.enterpriseId, (await staffUsers(tx, r)).filter((x) => x !== String(u.id)), {
      category: 'INFO', code: 'ITEM_HANDED_OVER', vars: { ...(await itemVars(tx, r)), instructions: type === 'PASS' ? `Surrender them to the item incharge by ${fmtDate(r.to_date)}.` : 'Internal purchase completed.' },
      link: `/item-requests/${id}`, actor: u.displayName,
    });
    return { number: r.request_number as string, type, amount, charge };
  });
}

/** Items of an Item Pass come back (all or part); lost / damaged ones are written off. */
export async function surrender(u: SessionUser, id: string, qty: Record<string, { back: number; lost: number; condition?: string | null }>, remarks: string | null, photo?: { mime: string; data: Buffer } | null) {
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
      if (q.back || q.lost) { any = true; await tx`update item_request_line set returned_qty = returned_qty + ${q.back}, lost_qty = lost_qty + ${q.lost}, return_condition = coalesce(${q.condition ?? null}, return_condition) where id = ${l.id}`; }
    }
    if (!any) throw new Error('Enter the quantity surrendered (or lost / damaged) for at least one item');
    if (photo) await tx`insert into item_request_photo (request_id, stage, mime, data, created_by) values (${id}, 'SURRENDER', ${photo.mime}, ${photo.data}, ${u.username})`;
    const [left] = await tx`select coalesce(sum(issued_qty - returned_qty - lost_qty), 0) q from item_request_line where request_id = ${id}`;
    const done = Number(left.q) <= 0.001;
    if (done) await tx`update item_request set status_code = 'RETURNED', closed_by = ${u.username}, closed_at = now(), last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    const summary = lines.map((l) => { const q = qty[String(l.id)]; return q && (q.back || q.lost) ? `${l.name}: ${q.back} back${q.condition ? ` (${q.condition.toLowerCase()})` : ''}${q.lost ? `, ${q.lost} lost/damaged` : ''}` : null; }).filter(Boolean).join('; ');
    await history(tx, id, done ? 'Surrendered – closed' : 'Partly surrendered', u.username, [summary, remarks].filter(Boolean).join(' · '));
    await notify(tx, u.enterpriseId, (await staffUsers(tx, r)).filter((x) => x !== String(u.id)), {
      category: 'INFO', code: 'ITEM_SURRENDERED', vars: { ...(await itemVars(tx, r)), status_text: done ? 'all items surrendered – closed' : 'items partly surrendered', details: summary },
      link: `/item-requests/${id}`, actor: u.displayName,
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
      category: 'INFO', code: 'ITEM_REMINDER', vars: { ...(await itemVars(sql, r)), days_label: days === 0 ? 'today' : `in ${days} day(s)` }, link: `/item-requests/${r.id}`, actor: 'System',
    });
    await sql`update item_request set reminder_sent_on = ${today} where id = ${r.id}`;
    await history(sql, r.id, 'Due-date reminder sent', 'SYSTEM');
  }
  const late = await sql`select r.* from item_request r join enterprise e on e.id = r.enterprise_id
    where r.request_type = 'PASS' and r.status_code = 'ISSUED' and r.to_date < ${today} and e.item_overdue_reminder_flag = 'Y'
      and (r.overdue_reminder_on is null or r.overdue_reminder_on < ${today}) ${enterpriseId ? sql`and r.enterprise_id = ${enterpriseId}` : sql``}`;
  for (const r of late) {
    const days = (Date.parse(today) - Date.parse(r.to_date)) / 86400000;
    const vars = { ...(await itemVars(sql, r)), days_overdue: days };
    sent += await notify(sql, r.enterprise_id, await staffUsers(sql, r), { category: 'INFO', code: 'ITEM_OVERDUE_STAFF', vars, link: `/item-requests/${r.id}`, actor: 'System' });
    sent += await notify(sql, r.enterprise_id, await deskUsers(sql, r.enterprise_id), { category: 'INFO', code: 'ITEM_OVERDUE_DESK', vars, link: `/item-requests/${r.id}`, actor: 'System' });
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


/**
 * Low-stock alert: when stock of an item at a business unit falls to or below its reorder level
 * (it was above before), the item desk and the users who enter stock are told.
 */
export async function alertLowStock(db: Tx | typeof sql, enterpriseId: string, buId: string, items: { itemId: string; before: number }[], actor: string | null = null) {
  if (!items.length) return 0;
  const now = await stockAt(db, buId, items.map((i) => i.itemId));
  const its = await db`select id, name, size_label, reorder_level from item where id in ${db(items.map((i) => i.itemId))}`;
  const low = its.filter((it) => { const b = items.find((x) => x.itemId === String(it.id))!.before; const a = now.get(String(it.id)) ?? 0; return b > Number(it.reorder_level) && a <= Number(it.reorder_level); });
  if (!low.length) return 0;
  const [bu] = await db`select name from business_unit_f where id = ${buId} order by effective_start_date desc limit 1`;
  const stockUsers = (await db`select distinct ua.id from user_account ua join user_role ur on ur.user_id = ua.id
    join role_privilege rp on rp.role_code = ur.role_code and rp.privilege_code = 'CD_STOCK_ENTRY_PRV' and rp.can_write = 'Y'
    where ua.enterprise_id = ${enterpriseId} and ua.active_flag = 'Y'`).map((r) => String(r.id));
  const to = [...new Set([...(await deskUsers(db, enterpriseId)), ...stockUsers])];
  return notify(db, enterpriseId, to, {
    category: 'INFO', code: 'LOW_STOCK', vars: { branch: bu?.name ?? 'a branch', items: low.map((l) => l.name).join(', '),
      details: low.map((l) => `${l.name}${l.size_label ? ` ${l.size_label}` : ''}: ${now.get(String(l.id)) ?? 0} left (reorder level ${Number(l.reorder_level)})`).join('; ') }, link: '/inventory', actor,
  });
}

/** Stock before a change – pass to alertLowStock afterwards. */
export async function stockBefore(db: Tx | typeof sql, buId: string, itemIds: string[]) {
  const m = await stockAt(db, buId, itemIds);
  return itemIds.map((itemId) => ({ itemId, before: m.get(itemId) ?? 0 }));
}

/** The staff member asks for a later To date on a handed-over Item Pass (approval: Item Pass Extension rules). */
export async function requestExtension(u: SessionUser, id: string, newTo: string, reason: string) {
  if (!reason?.trim()) throw new Error('Give a reason for the extension');
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from item_request where id = ${id} and enterprise_id = ${u.enterpriseId} for update`;
    if (!r) throw new Error('Request not found');
    const mine = String(r.requested_by_user_id) === String(u.id) || (!!u.personId && String(r.person_id) === String(u.personId));
    if (!mine) throw new Error('Only the staff member who has the items can ask for more time');
    if (r.request_type !== 'PASS' || r.status_code !== 'ISSUED') throw new Error('Only Item Passes with items handed over can be extended');
    if (!newTo || newTo <= r.to_date) throw new Error(`The new To date must be after ${fmtDate(r.to_date)}`);
    const [pend] = await tx`select 1 from item_request_extension where request_id = ${id} and status_code = 'PENDING'`;
    if (pend) throw new Error('An extension is already waiting for approval');
    const [ent] = await tx`select item_max_pass_days from enterprise where id = ${u.enterpriseId}`;
    const days = (Date.parse(newTo) - Date.parse(r.from_date)) / 86400000 + 1;
    if (ent?.item_max_pass_days && days > ent.item_max_pass_days) throw new Error(`An Item Pass can be for at most ${ent.item_max_pass_days} day(s) in all (Item Request Settings)`);
    const [x] = await tx`insert into item_request_extension (request_id, old_to_date, new_to_date, reason, requested_by) values (${id}, ${r.to_date}, ${newTo}, ${reason.trim()}, ${u.username}) returning id`;
    await history(tx, id, `Extension asked: to ${fmtDate(newTo)}`, u.username, reason.trim());
    const place = await staffPlacement(r.person_id);
    const sub = await submitRequest(tx, u, {
      process: 'ITEM_PASS_EXTEND', title: `Item Pass extension ${r.request_number} – ${u.displayName}`,
      summary: `${await lineText(tx, id)} · due ${fmtDate(r.to_date)} → ${fmtDate(newTo)} · ${reason.trim()}`,
      refTable: 'item_request_extension', refId: String(x.id), payload: { requestId: String(id) }, facts: { BUSINESS_UNIT: place?.business_unit_id, BRANCH: place?.branch_id },
    });
    if (sub) await tx`update item_request_extension set approval_request_id = ${sub.id} where id = ${x.id}`;
    if (!sub) { await applyExtension(tx, String(x.id), 'SYSTEM'); return { number: r.request_number as string, approved: true }; }
    return { number: r.request_number as string, approved: sub.status === 'APPROVED' };
  });
}

/** An approved extension moves the To date; reminders start again for the new date. */
export async function applyExtension(tx: Tx, extId: string, actor: string) {
  const [x] = await tx`update item_request_extension set status_code = 'APPROVED', decided_by = ${actor}, decided_at = now() where id = ${extId} and status_code = 'PENDING' returning *`;
  if (!x) return null;
  const [r] = await tx`update item_request set original_to_date = coalesce(original_to_date, to_date), to_date = ${x.new_to_date}, reminder_sent_on = null, overdue_reminder_on = null,
      last_updated_by = ${actor}, last_update_date = now() where id = ${x.request_id} and status_code = 'ISSUED' returning *`;
  if (!r) throw new Error('The items of this pass are no longer out – the extension cannot be applied');
  await history(tx, x.request_id, `Extended to ${fmtDate(x.new_to_date)}`, actor);
  if (actor === 'SYSTEM') await notify(tx, r.enterprise_id, await staffUsers(tx, r), { category: 'INFO', code: 'ITEM_EXTENDED', vars: { ...(await itemVars(tx, r)), new_to_date: fmtDate(x.new_to_date) }, link: `/item-requests/${r.id}`, actor });
  return r;
}

/** Item Passes still out with a staff member (for the profile, the dashboard and leaving). */
export async function itemsWithStaff(personId: string | number) {
  return sql`select r.id, r.request_number, r.from_date, r.to_date,
      (select string_agg(i.name || coalesce(' ' || i.size_label, '') || ' × ' || trim(to_char(l.issued_qty - l.returned_qty - l.lost_qty, 'FM999990.##')), ', ' order by l.id)
         from item_request_line l join item i on i.id = l.item_id where l.request_id = r.id and l.issued_qty - l.returned_qty - l.lost_qty > 0) items
    from item_request r where r.person_id = ${personId} and r.request_type = 'PASS' and r.status_code = 'ISSUED' order by r.to_date`;
}


/** Take the request's quantities off stock now (stock type "Held for item request"); refused when the branch does not have them. */
export async function holdStock(tx: Tx, r: { id: string; number: string; enterpriseId: string; buId: string; personId: string; by: string; actor: string }) {
  const lines = await tx`select l.item_id, l.quantity, l.unit_price, i.name, i.size_label from item_request_line l join item i on i.id = l.item_id where l.request_id = ${r.id} order by l.id`;
  const stock = await stockAt(tx, r.buId, lines.map((l) => String(l.item_id)));
  const short = lines.filter((l) => (stock.get(String(l.item_id)) ?? 0) < Number(l.quantity));
  if (short.length) throw new Error(`Not enough in stock at your branch: ${short.map((l) => `${l.name}${l.size_label ? ` ${l.size_label}` : ''} (asked ${Number(l.quantity)}, available ${stock.get(String(l.item_id)) ?? 0})`).join(', ')}.`);
  for (const l of lines)
    await tx`insert into stock_txn ${tx({ item_id: l.item_id, business_unit_id: r.buId, txn_date: todayISO(), txn_type_code: 'REQUEST_HOLD', quantity: -Number(l.quantity),
      unit_price: l.unit_price, person_id: r.personId, item_request_id: r.id, reference: r.number, remarks: 'Held for item request', created_by: r.by })}`;
  await alertLowStock(tx, r.enterpriseId, r.buId, lines.map((l) => ({ itemId: String(l.item_id), before: stock.get(String(l.item_id)) ?? 0 })), r.actor);
}

/** Put a rejected / cancelled request's held quantities back into stock. */
export async function releaseHold(tx: Tx | typeof sql, requestId: string | number) {
  const rows = await tx`delete from stock_txn where item_request_id = ${requestId} and txn_type_code = 'REQUEST_HOLD' returning quantity`;
  return rows.reduce((t, r) => t - Number(r.quantity), 0);
}
