'use server';
import { sql } from '@/lib/db';
import { requirePriv, can } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { withdrawRequest } from '@/lib/approvals';
import { submitItemRequests, handOver, surrender, sendItemReminders, history, TYPE_LABEL } from '@/lib/itemRequests';

export async function createItemRequest(fd: FormData) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV', 'WRITE');
  await act(backOf(fd, '/item-requests/new'), async () => {
    const o = formObj(fd);
    const items = fd.getAll('line_item').map(String), qtys = fd.getAll('line_qty').map(String);
    const lines = items.map((itemId, i) => ({ itemId, qty: Number(qtys[i] || 0) })).filter((l) => l.itemId);
    const made = await submitItemRequests(u, { lines, reason: o.reason ?? '', from: o.from_date, to: o.to_date });
    const txt = made.map((m) => `${TYPE_LABEL[m.type]} ${m.number}${m.status === 'APPROVED' ? ' (approved – collect from the item incharge)' : ' (sent for approval)'}`).join(' and ');
    return { to: made.length === 1 ? `/item-requests/${made[0].id}` : '/item-requests', msg: `Created ${txt}.${made.length > 1 ? ' Items for sale and items on pass are kept as separate requests.' : ''}` };
  });
}

/** The staff member cancels their own request before it is handed over. */
export async function cancelItemRequest(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const [r] = await sql`select * from item_request where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!r) throw new Error('Request not found');
    const mine = String(r.requested_by_user_id) === String(u.id) || (u.personId && String(r.person_id) === String(u.personId));
    if (!mine && !can(u, 'CD_ITEM_ISSUE_PRV', 'WRITE')) throw new Error('You can cancel only your own requests');
    if (!['PENDING', 'APPROVED'].includes(r.status_code)) throw new Error('Only requests not handed over yet can be cancelled');
    const why = formObj(fd).comments ?? null;
    if (r.status_code === 'PENDING' && r.approval_request_id) {
      const [ar] = await sql`select status_code from approval_request where id = ${r.approval_request_id}`;
      if (ar?.status_code === 'PENDING') await withdrawRequest(u, String(r.approval_request_id), why, !mine);
    }
    await sql`update item_request set status_code = 'CANCELLED', last_updated_by = ${u.username}, last_update_date = now() where id = ${id} and status_code in ('PENDING', 'APPROVED')`;
    await history(sql, id, 'Cancelled', u.username, why);
    return { msg: `${r.request_number} has been cancelled.` };
  });
}

export async function handOverItems(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_ISSUE_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const r = await handOver(u, id, formObj(fd).remarks ?? null);
    return { msg: r.type === 'PASS' ? `${r.number}: items handed over. The staff member gets a reminder before the due date.` : `${r.number}: items handed over – the internal purchase is complete.` };
  });
}

export async function surrenderItems(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_ISSUE_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const o = formObj(fd);
    const qty: Record<string, { back: number; lost: number }> = {};
    for (const [k, v] of fd.entries()) {
      const m = k.match(/^(back|lost)_(\d+)$/);
      if (m) (qty[m[2]] ??= { back: 0, lost: 0 })[m[1] as 'back' | 'lost'] = Number(v || 0);
    }
    const r = await surrender(u, id, qty, o.remarks ?? null);
    return { msg: r.done ? `${r.number}: all items are accounted for – the pass is closed. Surrendered items are back in stock.` : `${r.number}: surrender recorded. Some items are still with the staff member.` };
  });
}

export async function saveItemSettings(fd: FormData) {
  const u = await requirePriv('CD_ITEM_REQUEST_SETUP_PRV', 'WRITE');
  await act('/item-requests/settings', async () => {
    const o = formObj(fd);
    const days = Number(o.item_reminder_days);
    if (!Number.isInteger(days) || days < 0 || days > 14) throw new Error('Reminder days must be between 0 and 14');
    const max = o.item_max_pass_days ? Number(o.item_max_pass_days) : null;
    if (max !== null && !(Number.isInteger(max) && max >= 1)) throw new Error('Longest pass must be a whole number of days (or empty for no limit)');
    await sql`update enterprise set item_reminder_days = ${days}, item_overdue_reminder_flag = ${o.item_overdue_reminder_flag === 'Y' ? 'Y' : 'N'}, item_max_pass_days = ${max} where id = ${u.enterpriseId}`;
    return { msg: `Item Request settings saved – reminders go ${days} day(s) before the due date.` };
  });
}

export async function runItemReminders() {
  const u = await requirePriv('CD_ITEM_REQUEST_SETUP_PRV', 'WRITE');
  await act('/item-requests/settings', async () => {
    const r = await sendItemReminders(u.enterpriseId);
    return { msg: `Reminders checked: ${r.due} due soon, ${r.overdue} overdue · ${r.sent} notification(s) sent. (Each pass gets the due-date reminder once and the overdue reminder once a day.)` };
  });
}
