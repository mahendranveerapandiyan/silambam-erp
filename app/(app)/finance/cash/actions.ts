'use server';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, canAny } from '@/lib/auth';
import { act, backOf, formObj, todayISO } from '@/lib/util';
import { cashInHand, cashReceivers } from '@/lib/cash';
import { notify } from '@/lib/notifications';
import { assertFinanceOpen } from '@/lib/financeLock';

/** A collector hands cash to the office; it leaves their cash once the receiver confirms. */
export async function handOverCash(fd: FormData) {
  const u = await requirePriv('CD_CASH_HANDOVER_PRV', 'WRITE');
  await act(backOf(fd, '/finance/cash'), async () => {
    const o = formObj(fd);
    const amount = Number(o.amount), date = o.handover_date ?? todayISO();
    if (!(amount > 0)) throw new Error('Enter the amount handed over');
    if (date > todayISO()) throw new Error('The date cannot be in the future');
    await assertFinanceOpen(u, date);
    const to = (await cashReceivers(u.enterpriseId, u.id)).find((r) => String(r.id) === o.to_user_id);
    if (!to) throw new Error('Choose who received the cash');
    const me = (await cashInHand(u.enterpriseId)).find((x) => x.id === String(u.id));
    const free = Math.round(((me?.cash ?? 0) - (me?.pending ?? 0)) * 100) / 100;
    if (amount > free + 0.001) throw new Error(`You have ₹${free} in cash${me?.pending ? ` (₹${me.pending} already waiting for confirmation)` : ''} – you cannot hand over more.`);
    const [h] = await sql`insert into cash_handover (enterprise_id, from_user_id, to_user_id, handover_date, amount, remarks, created_by)
      values (${u.enterpriseId}, ${u.id}, ${to.id}, ${date}, ${amount}, ${o.remarks ?? null}, ${u.username}) returning id`;
    await notify(sql, u.enterpriseId, [String(to.id)], { category: 'APPROVAL', title: `Confirm cash ₹${amount} from ${u.displayName}`, body: o.remarks ?? `Handed over on ${date}`, link: '/finance/cash#confirm', actor: u.displayName });
    return { msg: `Handover of ₹${amount} to ${to.display_name} recorded – it leaves your cash once ${to.display_name} confirms (ref ${h.id}).` };
  });
}

/** The receiver confirms (cash counted) or rejects a handover. */
export async function decideHandover(id: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/finance/cash'), async () => {
    const o = formObj(fd);
    const [h] = await sql`select h.*, f.display_name from_name from cash_handover h join user_account f on f.id = h.from_user_id where h.id = ${id} and h.enterprise_id = ${u.enterpriseId}`;
    if (!h) throw new Error('Handover not found');
    if (String(h.to_user_id) !== String(u.id) && !canAny(u, ['CD_FINANCE_LOCK_PRV'])) throw new Error('Only the person who received the cash can confirm it');
    if (h.status_code !== 'PENDING') throw new Error(`This handover is already ${String(h.status_code).toLowerCase()}`);
    const ok = o.decision !== 'REJECT';
    await sql`update cash_handover set status_code = ${ok ? 'CONFIRMED' : 'REJECTED'}, decided_at = now(), decision_note = ${o.note ?? null} where id = ${id}`;
    await notify(sql, u.enterpriseId, [String(h.from_user_id)], { category: 'INFO', title: `Cash handover ₹${Number(h.amount)} ${ok ? 'confirmed' : 'rejected'} by ${u.displayName}`, body: o.note ?? null, link: '/finance/cash', actor: u.displayName });
    return { msg: ok ? `₹${Number(h.amount)} from ${h.from_name} confirmed – it is now in your cash.` : `The handover from ${h.from_name} was rejected – the cash stays with them.` };
  });
}
