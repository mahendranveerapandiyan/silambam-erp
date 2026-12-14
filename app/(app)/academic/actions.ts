'use server';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';

export async function saveAcademicYear(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_ACADEMIC_YEAR_PRV', 'WRITE');
  await act(backOf(fd, '/academic/years'), async () => {
    const o = formObj(fd);
    if ((!id && !o.code) || !o.name || !o.start_date || !o.end_date) throw new Error('Code, name, start and end dates are required');
    const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-');
    for (const [d, w] of [[o.start_date, 'start'], [o.end_date, 'end']] as const) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error(`The ${w} date "${d}" is not a valid date – check the year has 4 digits`);
    if (o.end_date <= o.start_date) throw new Error(`The end date (${fmt(o.end_date)}) must be after the start date (${fmt(o.start_date)})`);
    for (const d of [o.start_date, o.end_date]) if (Number(d.slice(0, 4)) < 1990 || Number(d.slice(0, 4)) > 2100) throw new Error(`${fmt(d)} does not look right – check the year`);
    const days = (Date.parse(o.end_date) - Date.parse(o.start_date)) / 86400000;
    if (days > 731) throw new Error(`An academic year of ${Math.round(days / 30)} months does not look right – check the dates (${fmt(o.start_date)} to ${fmt(o.end_date)})`);
    const [clash] = await sql`select name, start_date, end_date from academic_year where enterprise_id = ${u.enterpriseId} ${id ? sql`and id <> ${id}` : sql``}
      and start_date <= ${o.end_date} and end_date >= ${o.start_date}`;
    if (clash) throw new Error(`The dates overlap ${clash.name} (${fmt(clash.start_date)} to ${fmt(clash.end_date)}) – academic years cannot overlap`);
    const v = { name: o.name, start_date: o.start_date, end_date: o.end_date, status_code: o.status_code ?? 'OPEN', last_updated_by: u.username, last_update_date: new Date() };
    // the code is fixed once the year is created
    if (id) await sql`update academic_year set ${sql(v)}, object_version_number = object_version_number + 1 where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql`insert into academic_year ${sql({ ...v, code: o.code!.toUpperCase(), enterprise_id: u.enterpriseId, created_by: u.username })}`;
    // pages use the year whose dates contain the day they show – say so when today is outside this one
    const { todayISO } = await import('@/lib/util');
    const today = todayISO();
    const [cur] = await sql`select name from academic_year where enterprise_id = ${u.enterpriseId} and ${today}::date between start_date and end_date`;
    const note = today >= o.start_date && today <= o.end_date ? ' It is the current academic year.'
      : ` Note: today (${fmt(today)}) is ${today < o.start_date ? 'before' : 'after'} this year (${fmt(o.start_date)} to ${fmt(o.end_date)}), so it is not the current year${cur ? ` – the current year is ${cur.name}` : ' and there is no current year'}. Pages use the year whose dates contain the day they show.`;
    return { msg: `${o.name} academic year has been ${id ? 'updated' : 'created'}.${note}` };
  });
}
