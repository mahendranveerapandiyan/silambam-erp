import 'server-only';
import { sql, type Tx, type Row } from './db';
import { can, type SessionUser } from './auth';
import { seesAllStudents, myClasses } from './scope';
import { notify } from './notifications';
import { addDays, fmtDate, todayISO } from './util';

/*
 * Calendar: holidays and events for the whole enterprise (no targets) or for chosen business
 * units, branches, classes and sections. Saving one tells the people it is for – the staff of
 * that part of the school (for a class: its incharges), its students and their parents – through
 * the bell; a reminder follows the day(s) before. A holiday (event type tagged HOLIDAY) stops
 * student attendance for the classes it covers.
 */

export type TargetType = 'BUSINESS_UNIT' | 'BRANCH' | 'CLASS' | 'SECTION';
export const TARGET_PREFIX: Record<string, TargetType> = { BU: 'BUSINESS_UNIT', BR: 'BRANCH', CL: 'CLASS', SE: 'SECTION' };
const PREFIX_OF: Record<TargetType, string> = { BUSINESS_UNIT: 'BU', BRANCH: 'BR', CLASS: 'CL', SECTION: 'SE' };
export type Target = { type: TargetType; id: string };
export type Scope = { bu: string[]; br: string[]; cl: string[]; se: string[] };

/** Sees every calendar entry. */
export const isAllAccess = (u: SessionUser) => u.roles.includes('ADMIN') || seesAllStudents(u);
/**
 * May add / change entries for the whole school or any business unit, branch or class – and change
 * anyone's entries. Everyone else with Create calendar events (e.g. a class incharge) adds entries for
 * their own classes / sections only and changes only their own entries.
 */
export const managesAll = (u: SessionUser) => u.roles.includes('ADMIN') || can(u, 'CD_CALENDAR_ALL_PRV', 'WRITE');
export const canManage = (u: SessionUser) => can(u, 'CD_CALENDAR_EVENT_PRV', 'WRITE');

/** Options for "Who is it for": business units, branches, classes and sections (own classes only without all-students access). */
export async function targetOptions(u: SessionUser, asOf = todayISO()) {
  const E = u.enterpriseId;
  if (!managesAll(u)) {
    // the classes / sections this person is class incharge of (Staff › Class Incharges) – not every class they may view
    const mine = u.personId ? await sql`select distinct cf.id class_id, s.id section_id, bf.name || ' › ' || cf.name || ' › ' || sf.name label
      from class_incharge ci
      join class_f cf on cf.id = ci.class_id and ${asOf}::date between cf.effective_start_date and cf.effective_end_date
      join business_unit_f bf on bf.id = cf.business_unit_id and ${asOf}::date between bf.effective_start_date and bf.effective_end_date
      join section s on true join section_f sf on sf.id = s.id and sf.class_id = ci.class_id and ${asOf}::date between sf.effective_start_date and sf.effective_end_date
      where ci.person_id = ${u.personId} and ${asOf}::date between ci.start_date and ci.end_date and (ci.section_id is null or ci.section_id = s.id)
      order by label` : [];
    const classes = new Map<string, string>();
    for (const c of mine) classes.set(String(c.class_id), String(c.label).split(' › ').slice(0, 2).join(' › '));
    const sections = new Map<string, string>();
    for (const c of mine) sections.set(String(c.section_id), String(c.label));
    return [
      ...[...classes].map(([id, label]) => ({ value: `CL:${id}`, label: `Class · ${label}` })),
      ...[...sections].map(([id, label]) => ({ value: `SE:${id}`, label: `Section · ${label}` })),
    ];
  }
  const on = (t: string) => sql`${asOf}::date between ${sql(t)}.effective_start_date and ${sql(t)}.effective_end_date`;
  const bus = await sql`select b.id, f.name from business_unit b join business_unit_f f on f.id = b.id and ${on('f')} where b.enterprise_id = ${E} order by f.name`;
  const brs = await sql`select b.id, f.name, bf.name bu from branch b join branch_f f on f.id = b.id and ${on('f')} left join business_unit_f bf on bf.id = f.business_unit_id and ${on('bf')} where b.enterprise_id = ${E} order by bu, f.name`;
  const cls = await sql`select c.id, f.name, bf.name bu from class c join class_f f on f.id = c.id and ${on('f')} left join business_unit_f bf on bf.id = f.business_unit_id and ${on('bf')} where c.enterprise_id = ${E} order by bu, f.name`;
  const ses = await myClasses(u, asOf);
  return [
    ...bus.map((r) => ({ value: `BU:${r.id}`, label: `Business Unit · ${r.name}` })),
    ...brs.map((r) => ({ value: `BR:${r.id}`, label: `Branch · ${r.bu ? `${r.bu} › ` : ''}${r.name}` })),
    ...cls.map((r) => ({ value: `CL:${r.id}`, label: `Class · ${r.bu ? `${r.bu} › ` : ''}${r.name}` })),
    ...ses.map((c) => ({ value: `SE:${c.section_id}`, label: `Section · ${c.label}` })),
  ];
}

export const parseTargets = (values: string[]): Target[] =>
  [...new Set(values)].map((v) => { const [p, id] = v.split(':'); return TARGET_PREFIX[p] && /^\d+$/.test(id ?? '') ? { type: TARGET_PREFIX[p], id } : null; }).filter(Boolean) as Target[];
export const targetValue = (t: { target_type: string; target_id: string | number }) => `${PREFIX_OF[t.target_type as TargetType]}:${t.target_id}`;

/** "Who it is for" in words. */
export async function targetLabels(eventId: string | number) {
  const rows = await sql`select t.target_type,
      case t.target_type
        when 'BUSINESS_UNIT' then (select name from business_unit_f f where f.id = t.target_id order by effective_start_date desc limit 1)
        when 'BRANCH' then (select name from branch_f f where f.id = t.target_id order by effective_start_date desc limit 1)
        when 'CLASS' then (select name from class_f f where f.id = t.target_id order by effective_start_date desc limit 1)
        else (select cf.name || ' › ' || sf.name from section_f sf join class_f cf on cf.id = sf.class_id where sf.id = t.target_id order by sf.effective_start_date desc, cf.effective_start_date desc limit 1) end as name
    from calendar_event_target t where t.event_id = ${eventId} order by t.target_type, name`;
  return rows.length ? rows.map((r) => r.name as string).join(', ') : 'Everyone (whole school)';
}

/** What part of the school a user sees on the calendar (null = everything). */
export async function viewerScope(u: SessionUser): Promise<Scope | null> {
  if (isAllAccess(u)) return null;
  const today = todayISO();
  const s: Scope = { bu: [], br: [], cl: [], se: [] };
  const add = (k: keyof Scope, v: unknown) => { if (v !== null && v !== undefined) s[k].push(String(v)); };
  // staff: their business unit / branch, every class of that business unit, and the classes they are incharge of
  if (u.personId) {
    const [st] = await sql`select af.business_unit_id, af.branch_id from assignment a join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
      where a.person_id = ${u.personId} and a.assignment_type = 'STAFF'`;
    if (st) {
      add('bu', st.business_unit_id); add('br', st.branch_id);
      for (const c of await sql`select distinct f.id from class_f f where f.business_unit_id = ${st.business_unit_id ?? 0} or f.branch_id = ${st.branch_id ?? 0}`) add('cl', c.id);
    }
    for (const c of await sql`select class_id, section_id from class_incharge where person_id = ${u.personId} and ${today}::date between start_date and end_date`) { add('cl', c.class_id); add('se', c.section_id); }
    if (s.cl.length) for (const r of await sql`select distinct id from section_f where class_id in ${sql(s.cl)}`) add('se', r.id);
  }
  // parents / students: the placement of each child
  const kids = [
    ...(u.roles.includes('STUDENT') && u.personId ? [String(u.personId)] : []),
    ...(await sql`select person_id from user_student_access where user_id = ${u.id}`).map((r) => String(r.person_id)),
  ];
  if (kids.length) for (const k of await sql`select af.business_unit_id, af.branch_id, af.class_id, af.section_id from assignment a
      join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date where a.person_id in ${sql(kids)} and a.assignment_type = 'STUDENT'`) {
    add('bu', k.business_unit_id); add('br', k.branch_id); add('cl', k.class_id); add('se', k.section_id);
  }
  return s;
}

const inList = (ids: string[]) => (ids.length ? sql`in ${sql(ids)}` : sql`in (null)`);
/** SQL: the event (alias e) is shown to a viewer of this scope. */
export const visibleSql = (u: SessionUser, s: Scope | null) => s === null ? sql`true` : sql`(e.created_by_user_id = ${u.id} or not exists (select 1 from calendar_event_target t where t.event_id = e.id)
  or exists (select 1 from calendar_event_target t where t.event_id = e.id and (
    (t.target_type = 'BUSINESS_UNIT' and t.target_id ${inList(s.bu)}) or (t.target_type = 'BRANCH' and t.target_id ${inList(s.br)})
    or (t.target_type = 'CLASS' and t.target_id ${inList(s.cl)}) or (t.target_type = 'SECTION' and t.target_id ${inList(s.se)}))))`;

/** Events overlapping a date range that the user may see. */
export async function eventsFor(u: SessionUser, from: string, to: string, opts: { includeCancelled?: boolean; scope?: Scope | null } = {}) {
  const s = opts.scope === undefined ? await viewerScope(u) : opts.scope;
  return sql`select e.*, lv.meaning type_name, lv.tag type_tag from calendar_event e
    left join lookup_value lv on lv.lookup_type = 'CALENDAR_EVENT_TYPE' and lv.lookup_code = e.event_type_code
    where e.enterprise_id = ${u.enterpriseId} and e.start_date <= ${to} and e.end_date >= ${from} ${opts.includeCancelled ? sql`` : sql`and e.status_code = 'ACTIVE'`}
      and ${visibleSql(u, s)}
    order by e.start_date, e.start_time nulls first, e.id`;
}

/** The holiday covering a class (and section) on a date, if any. */
export async function holidayFor(classId: string, sectionId: string | null | undefined, date: string) {
  const [c] = await sql`select f.business_unit_id, f.branch_id from class_f f where f.id = ${classId}
    order by (${date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1`;
  if (!c) return null;
  const [h] = await sql`select e.title from calendar_event e join lookup_value lv on lv.lookup_type = 'CALENDAR_EVENT_TYPE' and lv.lookup_code = e.event_type_code and lv.tag = 'HOLIDAY'
    join class c on c.id = ${classId} and c.enterprise_id = e.enterprise_id
    where e.status_code = 'ACTIVE' and ${date}::date between e.start_date and e.end_date and (
      not exists (select 1 from calendar_event_target t where t.event_id = e.id)
      or exists (select 1 from calendar_event_target t where t.event_id = e.id and (
        (t.target_type = 'BUSINESS_UNIT' and t.target_id = ${c.business_unit_id ?? 0}) or (t.target_type = 'BRANCH' and t.target_id = ${c.branch_id ?? 0})
        or (t.target_type = 'CLASS' and t.target_id = ${classId}) or (t.target_type = 'SECTION' and t.target_id = ${sectionId ?? 0}))))
    order by e.id limit 1`;
  return (h?.title as string | undefined) ?? null;
}

/** Holidays by day (YYYY-MM-DD → title) for a class over a range – for the attendance register. */
export async function holidaysForClass(classId: string, sectionId: string | null, from: string, to: string) {
  const out = new Map<string, string>();
  for (let d = from; d <= to; d = addDays(d, 1)) { const h = await holidayFor(classId, sectionId, d); if (h) out.set(d, h); }
  return out;
}

/** Enterprise / business-unit wide holidays on a date (staff attendance banner). */
export async function staffHoliday(enterpriseId: string, date: string, buId?: string | null) {
  const [h] = await sql`select e.title, exists (select 1 from calendar_event_target t where t.event_id = e.id) partial from calendar_event e
    join lookup_value lv on lv.lookup_type = 'CALENDAR_EVENT_TYPE' and lv.lookup_code = e.event_type_code and lv.tag = 'HOLIDAY'
    where e.enterprise_id = ${enterpriseId} and e.status_code = 'ACTIVE' and ${date}::date between e.start_date and e.end_date
      and (not exists (select 1 from calendar_event_target t where t.event_id = e.id) ${buId ? sql`or exists (select 1 from calendar_event_target t where t.event_id = e.id and t.target_type = 'BUSINESS_UNIT' and t.target_id = ${buId})` : sql``})
    order by e.id limit 1`;
  return h ? (h.title as string) : null;
}

/** Who an event is for: user ids of its staff, students and parents (active logins). */
export async function audience(db: Tx | typeof sql, ev: Row) {
  const today = todayISO();
  const targets = await db`select target_type, target_id from calendar_event_target where event_id = ${ev.id}`;
  const ids = (t: string) => targets.filter((x) => x.target_type === t).map((x) => String(x.target_id));
  const [bu, br, cl, se] = [ids('BUSINESS_UNIT'), ids('BRANCH'), ids('CLASS'), ids('SECTION')];
  const all = !targets.length;
  const L = (a: string[]) => (a.length ? db`in ${db(a)}` : db`in (null)`);
  const students = (await db`select a.person_id from assignment a
      join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
      join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date and st.system_status_code = 'ACTIVE'
      where a.enterprise_id = ${ev.enterprise_id} and a.assignment_type = 'STUDENT'
        ${all ? db`` : db`and (af.business_unit_id ${L(bu)} or af.branch_id ${L(br)} or af.class_id ${L(cl)} or af.section_id ${L(se)})`}`).map((r) => String(r.person_id));
  const staff = (await db`select a.person_id from assignment a
      join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
      join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date and st.system_status_code = 'ACTIVE'
      where a.enterprise_id = ${ev.enterprise_id} and a.assignment_type = 'STAFF' and (${all ? db`true` : db`af.business_unit_id ${L(bu)} or af.branch_id ${L(br)}
        or exists (select 1 from class_incharge ci join class_f cf on cf.id = ci.class_id and ${today}::date between cf.effective_start_date and cf.effective_end_date
          where ci.person_id = a.person_id and ${today}::date <= ci.end_date and ci.start_date <= greatest(${today}::date, ${ev.start_date}::date)
            and (ci.class_id ${L(cl)} or cf.business_unit_id ${L(bu)} or cf.branch_id ${L(br)}
              or exists (select 1 from section_f sf where sf.id ${L(se)} and sf.class_id = ci.class_id and (ci.section_id is null or ci.section_id = sf.id))))`})`).map((r) => String(r.person_id));
  const users = async (q: PromiseLike<readonly unknown[]>) => ((await q) as Row[]).map((r) => String(r.id));
  const staffUsers = ev.notify_staff === 'Y' && staff.length ? await users(db`select distinct ua.id from user_account ua where ua.active_flag = 'Y' and ua.person_id in ${db(staff)}
    and exists (select 1 from user_role r where r.user_id = ua.id and r.role_code not in ('PARENT', 'STUDENT'))`) : [];
  const studentUsers = ev.notify_students === 'Y' && students.length ? await users(db`select distinct ua.id from user_account ua join user_role r on r.user_id = ua.id and r.role_code = 'STUDENT'
    where ua.active_flag = 'Y' and ua.person_id in ${db(students)}`) : [];
  const parentUsers = ev.notify_parents === 'Y' && students.length ? await users(db`select distinct ua.id from user_account ua join user_student_access x on x.user_id = ua.id
    join user_role r on r.user_id = ua.id and r.role_code = 'PARENT' where ua.active_flag = 'Y' and x.person_id in ${db(students)}`) : [];
  return { staff: staffUsers, students: studentUsers, parents: parentUsers, staffCount: staff.length, studentCount: students.length };
}

const when = (ev: Row) => {
  const dates = ev.start_date === ev.end_date ? fmtDate(ev.start_date) : `${fmtDate(ev.start_date)} to ${fmtDate(ev.end_date)}`;
  const t = (x: string | null) => (x ? String(x).slice(0, 5) : '');
  return `${dates}${ev.start_time ? `, ${t(ev.start_time)}${ev.end_time ? `–${t(ev.end_time)}` : ''}` : ''}`;
};

/** Tell the event's people about it: NEW, UPDATED, CANCELLED or REMINDER. Returns how many users were told. */
export async function announce(db: Tx | typeof sql, eventId: string, kind: 'NEW' | 'UPDATED' | 'CANCELLED' | 'REMINDER', actor: string, exceptUserId?: string | null) {
  const [ev] = await db`select e.*, lv.meaning type_name, lv.tag type_tag from calendar_event e
    left join lookup_value lv on lv.lookup_type = 'CALENDAR_EVENT_TYPE' and lv.lookup_code = e.event_type_code where e.id = ${eventId}`;
  if (!ev) return 0;
  const a = await audience(db, ev);
  const holiday = ev.type_tag === 'HOLIDAY';
  const what = holiday ? 'Holiday' : ev.type_name ?? 'Event';
  const days = Math.round((Date.parse(ev.start_date) - Date.parse(todayISO())) / 86400000);
  const name = String(ev.title).toLowerCase() === String(what).toLowerCase() ? ev.title : `${what} – ${ev.title}`;
  const code = kind === 'CANCELLED' ? 'CAL_CANCELLED' : kind === 'UPDATED' ? 'CAL_UPDATED' : kind === 'REMINDER' ? 'CAL_REMINDER' : holiday ? 'CAL_HOLIDAY' : 'CAL_NEW';
  const vars = {
    event_title: ev.title, event_type: what, event_type_lower: String(what).toLowerCase(), name, when: when(ev), date: fmtDate(ev.start_date), location: ev.location,
    for: await targetLabels(ev.id), holiday_note: holiday && kind !== 'CANCELLED' ? 'No classes – attendance is not taken.' : null, description: ev.description,
    days_label: days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`,
  };
  const month = String(ev.start_date).slice(0, 7);
  const skip = (ids: string[]) => ids.filter((id) => id !== String(exceptUserId ?? ''));
  let n = 0;
  n += await notify(db, ev.enterprise_id, skip(a.staff), { category: 'INFO', code, vars, link: `/calendar?m=${month}&e=${ev.id}`, actor });
  n += await notify(db, ev.enterprise_id, skip([...a.parents, ...a.students].filter((id) => !a.staff.includes(id))), { category: 'INFO', code, vars, link: `/portal/calendar?m=${month}&e=${ev.id}`, actor });
  await db`update calendar_event set notified_count = notified_count + ${n}, last_notified_at = now() where id = ${ev.id}`;
  return n;
}

/** Read and check the event form. */
export async function readEvent(u: SessionUser, fd: FormData) {
  const g = (k: string) => { const v = fd.get(k); return typeof v === 'string' && v.trim() ? v.trim() : null; };
  const title = g('title'), type = g('event_type_code'), start = g('start_date');
  const end = g('end_date') ?? start;
  if (!title) throw new Error('Enter the title');
  if (!type) throw new Error('Choose the type');
  if (!start || !end) throw new Error('Enter the date');
  if (end < start) throw new Error('The end date cannot be before the start date');
  const allDay = g('all_day') === 'Y';
  const st = allDay ? null : g('start_time'), et = allDay ? null : g('end_time');
  if (st && et && start === end && et <= st) throw new Error('The end time must be after the start time');
  const targets = parseTargets(fd.getAll('targets').map(String));
  if (!managesAll(u)) {
    if (!targets.length) throw new Error('Choose the classes / sections this is for (you can add events for your own classes only)');
    const allowed = new Set((await targetOptions(u, start)).map((o) => o.value));
    const bad = targets.filter((t) => !allowed.has(`${PREFIX_OF[t.type]}:${t.id}`));
    if (bad.length) throw new Error('You can add events only for your own classes');
  }
  const remind = Number(g('remind_days_before') ?? 0);
  return {
    v: { title, event_type_code: type, start_date: start, end_date: end, start_time: st, end_time: et, location: g('location'), description: g('description'),
      notify_staff: g('notify_staff') === 'Y' ? 'Y' : 'N', notify_students: g('notify_students') === 'Y' ? 'Y' : 'N', notify_parents: g('notify_parents') === 'Y' ? 'Y' : 'N',
      remind_days_before: Number.isInteger(remind) && remind >= 0 && remind <= 30 ? remind : 1 },
    targets, send: g('send_now') === 'Y',
  };
}

/** May this user change the event? Its creator, or anyone with all-students access. */
export async function editableEvent(u: SessionUser, id: string) {
  const [ev] = await sql`select * from calendar_event where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!ev) throw new Error('Event not found');
  if (!canManage(u) || !(managesAll(u) || String(ev.created_by_user_id) === String(u.id))) throw new Error('Only the person who created this entry (or an administrator) can change it');
  return ev;
}

let lastRun = 0;
/** Reminders N days before an event (sent once). Runs on page loads, at most every 15 minutes. */
export async function maybeSendCalendarReminders() {
  if (Date.now() - lastRun < 15 * 60 * 1000) return;
  lastRun = Date.now();
  try {
    const today = todayISO();
    const due = await sql`select id from calendar_event where status_code = 'ACTIVE' and remind_days_before > 0 and reminder_sent_on is null
      and start_date > ${today}::date and start_date - ${today}::date <= remind_days_before`;
    for (const e of due) {
      await announce(sql, String(e.id), 'REMINDER', 'System');
      await sql`update calendar_event set reminder_sent_on = ${today} where id = ${e.id}`;
    }
  } catch (e) { console.error('Calendar reminders failed', e); }
}

/**
 * Exams as calendar entries (same shape as calendar events, id "exam-<id>", `link` to open).
 * Staff see the exams of their part of the school (school-wide exams, their business unit / classes, or
 * exams their students sit); parents and students see the exams their children sit.
 */
export async function examsFor(u: SessionUser, from: string, to: string, opts: { scope?: Scope | null; portal?: boolean } = {}) {
  const s = opts.scope === undefined ? await viewerScope(u) : opts.scope;
  const kids = opts.portal ? [
    ...(u.roles.includes('STUDENT') && u.personId ? [String(u.personId)] : []),
    ...(await sql`select person_id from user_student_access where user_id = ${u.id}`).map((r) => String(r.person_id)),
  ] : [];
  const L = (a: string[]) => (a.length ? sql`in ${sql(a)}` : sql`in (null)`);
  const rows = await sql`select x.id, x.name, x.exam_date, x.status_code, x.exam_type_code,
      (select meaning from lookup_value where lookup_type = 'EXAM_TYPE' and lookup_code = x.exam_type_code) type_name
    from exam x where x.enterprise_id = ${u.enterpriseId} and x.exam_date between ${from} and ${to}
      and ${opts.portal ? sql`x.status_code <> 'DRAFT' and exists (select 1 from exam_candidate c where c.exam_id = x.id and c.person_id ${L(kids)})`
        : s === null ? sql`true`
        : sql`x.status_code <> 'DRAFT' and ((x.business_unit_id is null and x.class_id is null) or x.business_unit_id ${L(s.bu)} or x.class_id ${L(s.cl)}
            or exists (select 1 from exam_candidate c join assignment a on a.person_id = c.person_id and a.assignment_type = 'STUDENT'
              join assignment_f af on af.id = a.id and x.exam_date between af.effective_start_date and af.effective_end_date where c.exam_id = x.id and af.class_id ${L(s.cl)}))`}
    order by x.exam_date, x.id`;
  return rows.map((r): Row => ({
    id: `exam-${r.id}`, exam_id: String(r.id), title: r.name as string, event_type_code: 'EXAM', type_name: (r.type_name as string) ?? 'Exam', type_tag: null,
    start_date: r.exam_date as string, end_date: r.exam_date as string, start_time: null, end_time: null, location: null, description: null,
    status_code: 'ACTIVE', exam_status: r.status_code as string, link: opts.portal ? '/portal' : `/exams/${r.id}`,
  }));
}
