'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, fmtDate } from '@/lib/util';
import { readEvent, announce, editableEvent } from '@/lib/calendar';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';

/** Create or change a calendar entry; the people it is for are told (unless "notify" is unticked). */
export async function saveEvent(fd: FormData) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  const id = typeof fd.get('_id') === 'string' && fd.get('_id') ? String(fd.get('_id')) : null;
  await act(backOf(fd, '/calendar'), async () => {
    await enforceRequired(u.enterpriseId, 'CALENDAR_EVENT', fd);
    const { v: base, targets, send } = await readEvent(u, fd);
    const [prev] = id ? await sql`select attributes from calendar_event where id = ${id} and enterprise_id = ${u.enterpriseId}` : [];
    const v = { ...base, attributes: (await parseAttributes(u.enterpriseId, 'CALENDAR_EVENT', fd, prev?.attributes ?? {})) as any };
    let n = 0, eventId = id;
    await sql.begin(async (tx) => {
      if (id) {
        const old = await editableEvent(u, id);
        if (old.status_code === 'CANCELLED') throw new Error('This entry is cancelled');
        // a new date gets a fresh reminder
        const reset = old.start_date !== v.start_date ? { reminder_sent_on: null } : {};
        await tx`update calendar_event set ${tx({ ...v, ...reset, last_updated_by: u.username, last_update_date: new Date() })} where id = ${id}`;
        await tx`delete from calendar_event_target where event_id = ${id}`;
      } else {
        const [e] = await tx`insert into calendar_event ${tx({ ...v, enterprise_id: u.enterpriseId, created_by: u.username, created_by_user_id: u.id, last_updated_by: u.username })} returning id`;
        eventId = String(e.id);
      }
      for (const t of targets) await tx`insert into calendar_event_target (event_id, target_type, target_id) values (${eventId}, ${t.type}, ${t.id})`;
      if (send) n = await announce(tx, eventId!, id ? 'UPDATED' : 'NEW', u.displayName ?? u.username, u.id);
    });
    return { to: `/calendar?m=${v.start_date.slice(0, 7)}&e=${eventId}`, msg: `${v.title} (${fmtDate(v.start_date)}) ${id ? 'updated' : 'added to the calendar'}.${send ? ` ${n} people notified.` : ' No one was notified.'}` };
  });
}

export async function cancelEvent(id: string, fd: FormData) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  await act(backOf(fd, '/calendar'), async () => {
    const ev = await editableEvent(u, id);
    let n = 0;
    await sql.begin(async (tx) => {
      await tx`update calendar_event set status_code = 'CANCELLED', last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
      if (fd.get('notify') === 'Y') n = await announce(tx, id, 'CANCELLED', u.displayName ?? u.username, u.id);
    });
    return { msg: `${ev.title} has been cancelled.${n ? ` ${n} people notified.` : ''}` };
  });
}

export async function deleteEvent(id: string, fd: FormData) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  await act(backOf(fd, '/calendar'), async () => {
    const ev = await editableEvent(u, id);
    await sql`delete from calendar_event where id = ${id}`;
    return { to: `/calendar?m=${String(ev.start_date).slice(0, 7)}`, msg: `${ev.title} has been deleted.` };
  });
}

export async function resendEvent(id: string, fd: FormData) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  await act(backOf(fd, '/calendar'), async () => {
    const ev = await editableEvent(u, id);
    if (ev.status_code !== 'ACTIVE') throw new Error('This entry is cancelled');
    const n = await announce(sql, id, 'NEW', u.displayName ?? u.username, u.id);
    return { msg: `${n} people notified again about ${ev.title}.` };
  });
}
