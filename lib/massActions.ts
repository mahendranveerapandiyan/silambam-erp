import 'server-only';
import ExcelJS from 'exceljs';
import { sql } from './db';
import type { SessionUser } from './auth';
import { applyAssignmentAction } from './assignmentActions';
import { recordSeparation, periodEnd } from './separation';
import { notify } from './notifications';
import { createLogin } from './hire';
import { makeUsername, personLoginInfo } from './usernames';
import { mobileUsername, tempPassword } from './siblings';
import { studentScopeSql } from './scope';
import { fullName, personAsOf, nm, academicYearOn, type PersonKind } from './people';
import { fmtDate, todayISO } from './util';
import type { Result } from './bulkPeople';

/*
 * Mass actions on the people ticked in the Student / Staff Directory: an assignment action for all
 * (only the values filled in change), termination, a notification, logins, export to Excel.
 * Each person is done on their own, so one failure does not stop the others.
 */

/** The ticked people the user may act on, with their numbers and names. */
export async function selectedPeople(u: SessionUser, kind: PersonKind, ids: string[]) {
  const clean = [...new Set(ids.filter((x) => /^\d+$/.test(x)))].slice(0, 500);
  if (!clean.length) return [];
  const today = todayISO();
  return sql`select a.person_id, a.assignment_number, ${fullName()} full_name, st.system_status_code status
    from assignment a
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    join person p on p.id = a.person_id ${personAsOf(today)}
    left join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = ${kind} and a.person_id in ${sql(clean)} ${kind === 'STUDENT' ? studentScopeSql(u, today) : sql``}
    order by full_name`;
}

type P = { person_id: string | number; assignment_number: string; full_name: string };
const each = async (people: P[], fn: (p: P) => Promise<Partial<Result> & { message: string }>) => {
  const out: Result[] = [];
  for (const [i, p] of people.entries()) {
    try { out.push({ row: i + 1, name: p.full_name, number: p.assignment_number, personId: String(p.person_id), ok: true, ...(await fn(p)) }); }
    catch (e) { out.push({ row: i + 1, name: p.full_name, number: p.assignment_number, personId: String(p.person_id), ok: false, message: (e as Error).message }); }
  }
  return out;
};

export const massAssignment = (u: SessionUser, kind: PersonKind, people: P[], o: Record<string, string | null>) =>
  each(people, async (p) => ({ message: (await applyAssignmentAction(u, kind, String(p.person_id), { ...o, mode: 'UPDATE' }, { keepCurrent: true })).msg }));

/**
 * Students: each one moves to the next grade of their current grade (Setup › Student Grades › Next Grade),
 * with the promotion action from the effective date. Academic year AUTO = the year that holds the date.
 * Everything else stays as each student has it.
 */
export const massPromote = (u: SessionUser, people: P[], o: Record<string, string | null>) =>
  each(people, async (p) => {
    const date = o.effective_date!;
    const [g] = await sql`select af.student_grade_id cur,
        (select name from student_grade_f x where x.id = af.student_grade_id order by (${date}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) cur_name,
        (select next_grade_id from student_grade_f x where x.id = af.student_grade_id and ${date}::date between x.effective_start_date and x.effective_end_date) next_id
      from assignment a join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
      where a.person_id = ${p.person_id} and a.assignment_type = 'STUDENT'`;
    if (!g) throw new Error(`No student record is effective on ${date}`);
    if (!g.cur) throw new Error('No grade / level is set on the student record – promote this one on their page');
    if (!g.next_id) throw new Error(`${g.cur_name} has no Next Grade (Setup › Student Grades) – set it, or promote this one on their page`);
    const [n] = await sql`select name from student_grade_f where id = ${g.next_id} and ${date}::date between effective_start_date and effective_end_date`;
    if (!n) throw new Error(`The next grade of ${g.cur_name} is not effective on ${date}`);
    let year = o.academic_year_id;
    if (year === 'AUTO') year = (await academicYearOn(u.enterpriseId, date))?.id?.toString() ?? null;
    const r = await applyAssignmentAction(u, 'STUDENT', String(p.person_id), { action_id: o.action_id, effective_date: date, action_reason_code: o.action_reason_code, comments: o.comments,
      student_grade_id: String(g.next_id), academic_year_id: year || null, mode: 'UPDATE' }, { keepCurrent: true });
    return { message: `${g.cur_name} → ${n.name}. ${r.msg}` };
  });

/** Staff: terminate all; an empty last working date = each one's notice period from the notification date. */
export const massTerminate = (u: SessionUser, people: P[], o: Record<string, string | null>) =>
  each(people, async (p) => {
    let lwd = o.last_working_date;
    if (!lwd) {
      const [a] = await sql`select notice_period, notice_unit from assignment where person_id = ${p.person_id} and assignment_type = 'STAFF'`;
      lwd = periodEnd(o.notification_date ?? todayISO(), a?.notice_period, a?.notice_unit) ?? o.notification_date;
    }
    return { message: await recordSeparation(u, String(p.person_id), { ...o, last_working_date: lwd }) };
  });

/** A bell notification to the people (staff), or to the students and / or their parents. */
export async function massNotify(u: SessionUser, kind: PersonKind, people: P[], o: Record<string, string | null>) {
  if (!o.title) throw new Error('Enter the title of the message');
  const ids = people.map((p) => String(p.person_id));
  const toStudents = kind === 'STAFF' || o.to !== 'PARENTS', toParents = kind === 'STUDENT' && o.to !== 'STUDENTS';
  const own = toStudents ? await sql`select id, person_id from user_account where active_flag = 'Y' and person_id in ${sql(ids)}` : [];
  const par = toParents ? await sql`select distinct ua.id, x.person_id from user_account ua join user_student_access x on x.user_id = ua.id where ua.active_flag = 'Y' and x.person_id in ${sql(ids)}` : [];
  const link = kind === 'STAFF' ? '/notifications' : null;
  await notify(sql, u.enterpriseId, [...own, ...par].map((r) => String(r.id)), { category: 'INFO', title: o.title, body: o.body, link, actor: u.displayName });
  return people.map((p, i) => {
    const n = own.filter((r) => String(r.person_id) === String(p.person_id)).length + par.filter((r) => String(r.person_id) === String(p.person_id)).length;
    return { row: i + 1, name: p.full_name, number: p.assignment_number, personId: String(p.person_id), ok: n > 0, message: n ? `Sent to ${n} login(s)` : 'No login to send to' } as Result;
  });
}

/** Logins for those without one: parents (user name = primary contact mobile) or staff (User Name Rules). */
export const massLogins = (u: SessionUser, kind: PersonKind, people: P[]) =>
  each(people, async (p) => {
    const pid = String(p.person_id);
    if (kind === 'STUDENT') {
      const [has] = await sql`select ua.username from user_student_access x join user_account ua on ua.id = x.user_id join user_role r on r.user_id = ua.id and r.role_code = 'PARENT'
        where x.person_id = ${pid} and ua.active_flag = 'Y' limit 1`;
      if (has) return { message: `Already has the parent login ${has.username}`, login: has.username };
      const [pc] = await sql`select phone, name from person_contact where person_id = ${pid} and phone is not null order by primary_flag desc, id limit 1`;
      const m = mobileUsername(pc?.phone);
      if (!m) throw new Error('No 10-digit mobile number for a parent – add it under Parents / Contacts');
      const [ex] = await sql`select ua.id, exists (select 1 from user_role r where r.user_id = ua.id and r.role_code = 'PARENT') parent from user_account ua where lower(ua.username) = ${m}`;
      if (ex && !ex.parent) throw new Error(`The mobile number ${m} is already the user name of a staff / student login`);
      if (ex) { await sql`insert into user_student_access values (${ex.id}, ${pid}) on conflict do nothing`; return { message: `Added to the existing parent login ${m}`, login: m }; }
      const pw = tempPassword();
      await sql.begin((tx) => createLogin(tx, u, m, pw, `Parent of ${p.full_name}`, null, ['PARENT'], [pid]));
      return { message: 'Parent login created', login: m, password: pw };
    }
    const [has] = await sql`select username from user_account where person_id = ${pid} and active_flag = 'Y' limit 1`;
    if (has) return { message: `Already has the login ${has.username}`, login: has.username };
    const pw = tempPassword();
    let username = '';
    await sql.begin(async (tx) => {
      const info = await personLoginInfo(tx, pid, todayISO(), 'STAFF');
      if (!info) throw new Error('No staff record');
      username = await makeUsername(tx, u.enterpriseId, 'STAFF', { number: info.number, first: info.first, last: info.last, email: info.email });
      await createLogin(tx, u, username, pw, p.full_name, pid, ['STAFF']);
    });
    return { message: 'Login created (role Staff)', login: username, password: pw };
  });

/** The ticked people as an Excel sheet. */
export async function exportPeople(u: SessionUser, kind: PersonKind, ids: string[]) {
  const people = await selectedPeople(u, kind, ids);
  const today = todayISO();
  const pids = people.map((p) => String(p.person_id));
  const rows = pids.length ? await sql`
    select a.assignment_number, p.person_number, ${fullName()} full_name, p.date_of_birth, pf.gender_code, pf.phone, pf.email, pf.city, a.original_start_date,
      ${nm('business_unit', 'af.business_unit_id', today)} bu, ${nm('branch', 'af.branch_id', today)} branch, ${nm('class', 'af.class_id', today)} cls, ${nm('section', 'af.section_id', today)} sec,
      ${nm('job', 'af.job_id', today)} job, ${nm('department', 'af.department_id', today)} dept, st.name status, af.fee_frequency_code,
      (select string_agg(c.relationship_code || ': ' || c.name || coalesce(' ' || c.phone, ''), '; ') from person_contact c where c.person_id = p.id) contacts
    from assignment a join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    join person p on p.id = a.person_id ${personAsOf(today)}
    left join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date
    where a.assignment_type = ${kind} and a.person_id in ${sql(pids)} order by full_name` : [];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind === 'STUDENT' ? 'Students' : 'Staff');
  ws.columns = [
    { header: kind === 'STUDENT' ? 'Student No.' : 'Staff No.', key: 'assignment_number', width: 20 }, { header: 'Person No.', key: 'person_number', width: 12 }, { header: 'Name', key: 'full_name', width: 28 },
    { header: 'Date of Birth', key: 'dob', width: 14 }, { header: 'Gender', key: 'gender_code', width: 8 }, { header: 'Mobile', key: 'phone', width: 14 }, { header: 'Email', key: 'email', width: 24 }, { header: 'City', key: 'city', width: 14 },
    { header: 'Business Unit', key: 'bu', width: 18 }, { header: 'Branch', key: 'branch', width: 18 },
    ...(kind === 'STUDENT' ? [{ header: 'Class', key: 'cls', width: 16 }, { header: 'Section', key: 'sec', width: 12 }, { header: 'Fee Frequency', key: 'fee_frequency_code', width: 12 }, { header: 'Parents / Contacts', key: 'contacts', width: 50 }]
      : [{ header: 'Job', key: 'job', width: 18 }, { header: 'Department', key: 'dept', width: 18 }, { header: 'Contacts', key: 'contacts', width: 40 }]),
    { header: 'Status', key: 'status', width: 14 }, { header: kind === 'STUDENT' ? 'Admitted' : 'Hired', key: 'since', width: 14 },
  ];
  for (const r of rows) ws.addRow({ ...r, dob: fmtDate(r.date_of_birth), since: fmtDate(r.original_start_date) });
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
