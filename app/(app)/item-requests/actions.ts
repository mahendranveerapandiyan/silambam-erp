'use server';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';
import { sql } from '@/lib/db';
import { requirePriv, can } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { withdrawRequest } from '@/lib/approvals';
import { submitItemRequests, handOver, surrender, sendItemReminders, requestExtension, releaseHold, history, TYPE_LABEL } from '@/lib/itemRequests';
import { photoToJpeg } from '@/lib/images';

export async function createItemRequest(fd: FormData) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV', 'WRITE');
  await act(backOf(fd, '/item-requests/new'), async () => {
    const o = formObj(fd);
    const items = fd.getAll('line_item').map(String), qtys = fd.getAll('line_qty').map(String);
    const lines = items.map((itemId, i) => ({ itemId, qty: Number(qtys[i] || 0) })).filter((l) => l.itemId);
    await enforceRequired(u.enterpriseId, 'ITEM_REQUEST', fd);
    const made = await submitItemRequests(u, { lines, reason: o.reason ?? '', from: o.from_date, to: o.to_date, attributes: await parseAttributes(u.enterpriseId, 'ITEM_REQUEST', fd) });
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
    const [h] = await sql`select coalesce(-sum(quantity), 0)::numeric q from stock_txn where item_request_id = ${id} and txn_type_code = 'REQUEST_HOLD'`;
    const heldQty = Number(h.q);
    if (r.status_code === 'PENDING' && r.approval_request_id) {
      const [ar] = await sql`select status_code from approval_request where id = ${r.approval_request_id}`;
      if (ar?.status_code === 'PENDING') await withdrawRequest(u, String(r.approval_request_id), why, !mine);
    }
    let back = 0;
    await sql.begin(async (tx) => {
      await tx`update item_request set status_code = 'CANCELLED', last_updated_by = ${u.username}, last_update_date = now() where id = ${id} and status_code in ('PENDING', 'APPROVED')`;
      back = await releaseHold(tx, id);
      await history(tx, id, 'Cancelled', u.username, [why, back ? `${back} item(s) back in stock` : null].filter(Boolean).join(' · ') || null);
    });
    return { msg: `${r.request_number} has been cancelled.${heldQty || back ? ` ${heldQty || back} item(s) are back in stock.` : ''}` };
  });
}

export async function handOverItems(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_ISSUE_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const o = formObj(fd);
    const conditions: Record<string, string> = {};
    for (const [k, v] of fd.entries()) { const m = k.match(/^cond_(\d+)$/); if (m && v) conditions[m[1]] = String(v); }
    const photo = await photoToJpeg(fd.get('photo'), 250_000);
    const r = await handOver(u, id, { remarks: o.remarks ?? null, conditions, photo, charge: o.charge_mode === 'FREE' ? 'FREE' : 'PAID', paymentMode: o.payment_mode_code });
    return { msg: r.type === 'PASS' ? `${r.number}: items handed over. The staff member gets a reminder before the due date.`
      : `${r.number}: items handed over – the internal purchase is complete${r.charge === 'PAID' ? ` and ₹${r.amount} is recorded as income in Finance` : ' (free – internal use)'}.` };
  });
}

export async function surrenderItems(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_ISSUE_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const o = formObj(fd);
    const qty: Record<string, { back: number; lost: number; condition?: string | null }> = {};
    for (const [k, v] of fd.entries()) {
      const m = k.match(/^(back|lost|cond)_(\d+)$/);
      if (!m) continue;
      const q = (qty[m[2]] ??= { back: 0, lost: 0 });
      if (m[1] === 'cond') q.condition = v ? String(v) : null; else q[m[1] as 'back' | 'lost'] = Number(v || 0);
    }
    const r = await surrender(u, id, qty, o.remarks ?? null, await photoToJpeg(fd.get('photo'), 250_000));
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
    await sql`update enterprise set item_reminder_days = ${days}, item_overdue_reminder_flag = ${o.item_overdue_reminder_flag === 'Y' ? 'Y' : 'N'}, item_max_pass_days = ${max},
      item_purchase_charge = ${o.item_purchase_charge === 'FREE' ? 'FREE' : 'PAID'} where id = ${u.enterpriseId}`;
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

/** The staff member asks for more time on an Item Pass. */
export async function extendItemPass(id: string, fd: FormData) {
  const u = await requirePriv('CD_ITEM_REQUEST_PRV', 'WRITE');
  await act(backOf(fd, `/item-requests/${id}`), async () => {
    const o = formObj(fd);
    const r = await requestExtension(u, id, o.new_to_date ?? '', o.reason ?? '');
    return { msg: r.approved ? `${r.number} has been extended.` : `Your extension of ${r.number} has been sent for approval. Until it is approved the old due date stays.` };
  });
}
