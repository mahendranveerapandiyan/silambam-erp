import 'server-only';
import { sql, type Row } from './db';
import type { SessionUser } from './auth';
import { studentScopeSql, myClasses } from './scope';
import { refOptions } from './dt';
import { lookupOptions } from './lookups';

export type PersonKind = 'STUDENT' | 'STAFF';

export const fullName = (alias = 'pf') =>
  sql`trim(concat_ws(' ', ${sql(alias + '.first_name')}, ${sql(alias + '.middle_name')}, ${sql(alias + '.last_name')}))`;

/** Name of a date-tracked record as of a date. */
export const nm = (table: string, col: string, asOf: string) =>
  sql`(select n.name from ${sql(table + '_f')} n where n.id = ${sql(col)} and ${asOf}::date between n.effective_start_date and n.effective_end_date)`;

/** Person version effective on asOf, falling back to the closest one. */
export const personAsOf = (asOf: string, pAlias = 'p') =>
  sql`left join lateral (select * from person_f x where x.id = ${sql(pAlias + '.id')}
        order by (${asOf}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) pf on true`;

export async function peopleList(
  u: SessionUser,
  kind: PersonKind,
  asOf: string,
  f: { q?: string | null; bu?: string | null; branch?: string | null; cls?: string | null; grade?: string | null; status?: string | null; since_from?: string | null; since_to?: string | null },
  page = 1,
  pageSize = 100,
) {
  const like = f.q ? `%${f.q}%` : null;
  const status = f.status || 'ACTIVE';
  return sql`
    select a.id assignment_id, a.assignment_number, a.original_start_date, p.id person_id, p.person_number, p.date_of_birth,
      ${fullName()} as full_name, pf.phone, pf.gender_code, af.*,
      st.system_status_code, st.name status_name,
      ${nm('business_unit', 'af.business_unit_id', asOf)} bu_name,
      ${nm('branch', 'af.branch_id', asOf)} branch_name,
      ${nm('class', 'af.class_id', asOf)} class_name,
      ${nm('section', 'af.section_id', asOf)} section_name,
      ${nm('student_grade', 'af.student_grade_id', asOf)} grade_name,
      ${nm('house', 'af.house_id', asOf)} house_name,
      ${nm('job', 'af.job_id', asOf)} job_name,
      ${nm('department', 'af.department_id', asOf)} department_name,
      ${nm('staff_grade', 'af.staff_grade_id', asOf)} staff_grade_name,
      exists (select 1 from person_photo ph where ph.person_id = p.id) has_photo,
      count(*) over () as total_count
    from assignment a
    join assignment_f af on af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date
    join person p on p.id = a.person_id
    ${personAsOf(asOf)}
    left join assignment_status_f st on st.id = af.assignment_status_id and ${asOf}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = ${kind}
      ${kind === 'STUDENT' ? studentScopeSql(u, asOf) : sql``}
      ${status !== 'ALL' ? sql`and st.system_status_code = ${status}` : sql``}
      ${f.bu ? sql`and af.business_unit_id = ${f.bu}` : sql``}
      ${f.branch ? sql`and af.branch_id = ${f.branch}` : sql``}
      ${f.cls ? sql`and af.class_id = ${f.cls}` : sql``}
      ${f.grade ? sql`and af.student_grade_id = ${f.grade}` : sql``}
      ${f.since_from ? sql`and a.original_start_date >= ${f.since_from}` : sql``}
      ${f.since_to ? sql`and a.original_start_date <= ${f.since_to}` : sql``}
      ${like ? sql`and (a.assignment_number ilike ${like} or p.person_number ilike ${like} or ${fullName()} ilike ${like} or pf.phone ilike ${like}
        or exists (select 1 from person_identifier pi where pi.person_id = p.id and pi.id_number_norm like ${'%' + (f.q ?? '').replace(/[\s-]/g, '').toUpperCase() + '%'}))` : sql``}
    order by full_name
    limit ${pageSize} offset ${(Math.max(1, page) - 1) * pageSize}`;
}

export async function personDetail(personId: string, asOf: string) {
  const [p] = await sql`
    select p.*, pf.*, p.id as id, ${fullName()} as full_name,
      exists (select 1 from person_photo ph where ph.person_id = p.id) has_photo
    from person p ${personAsOf(asOf)} where p.id = ${personId}`;
  return p;
}

export async function assignmentFor(personId: string, kind: PersonKind, asOf: string) {
  const [a] = await sql`
    select a.id assignment_id, a.assignment_number, a.original_start_date, a.person_id, af.*,
      st.system_status_code, st.name status_name,
      ${nm('action', 'af.action_id', asOf)} action_name,
      ${nm('legal_employer', 'af.legal_employer_id', asOf)} le_name,
      ${nm('business_unit', 'af.business_unit_id', asOf)} bu_name,
      ${nm('branch', 'af.branch_id', asOf)} branch_name,
      ${nm('location', 'af.location_id', asOf)} location_name,
      ${nm('class', 'af.class_id', asOf)} class_name,
      ${nm('section', 'af.section_id', asOf)} section_name,
      ${nm('student_grade', 'af.student_grade_id', asOf)} grade_name,
      ${nm('house', 'af.house_id', asOf)} house_name,
      ${nm('club', 'af.club_id', asOf)} club_name,
      ${nm('community', 'af.community_id', asOf)} community_name,
      ${nm('person_type', 'af.person_type_id', asOf)} person_type_name,
      ${nm('job', 'af.job_id', asOf)} job_name,
      ${nm('staff_grade', 'af.staff_grade_id', asOf)} staff_grade_name,
      ${nm('department', 'af.department_id', asOf)} department_name,
      ${nm('position', 'af.position_id', asOf)} position_name,
      (select name from academic_year y where y.id = af.academic_year_id) academic_year_name
    from assignment a
    join assignment_f af on af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date
    left join assignment_status_f st on st.id = af.assignment_status_id and ${asOf}::date between st.effective_start_date and st.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = ${kind}`;
  return a as Row | undefined;
}

/**
 * Staff with an Active assignment, one entry per active version (start / end), so
 * date-aware drop-downs only offer people active on the chosen date.
 */
export async function activeStaffPeriods(enterpriseId: string) {
  return sql`
    select a.person_id, a.assignment_number, af.effective_start_date start_date, af.effective_end_date end_date,
      (select trim(concat_ws(' ', x.first_name, x.last_name)) from person_f x where x.id = a.person_id order by x.effective_start_date desc limit 1) full_name
    from assignment a
    join assignment_f af on af.id = a.id
    join assignment_status_f st on st.id = af.assignment_status_id and af.effective_start_date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${enterpriseId} and a.assignment_type = 'STAFF' and st.system_status_code = 'ACTIVE'
    order by full_name, af.effective_start_date`;
}

/**
 * A staff member's manager on a date: the manager on their assignment, otherwise
 * the active holder of their position's parent position (position hierarchy).
 */
export async function managerOf(personId: string, asOf: string) {
  const [r] = await sql`
    select af.manager_person_id, af.position_id,
      (select pf.parent_position_id from position_f pf where pf.id = af.position_id and ${asOf}::date between pf.effective_start_date and pf.effective_end_date) parent_position_id
    from assignment a join assignment_f af on af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STAFF'`;
  if (!r) return null;
  const who = (pid: string) => sql`select a.person_id, a.assignment_number, trim(concat_ws(' ', x.first_name, x.last_name)) full_name
    from assignment a left join lateral (select * from person_f y where y.id = a.person_id order by (${asOf}::date between y.effective_start_date and y.effective_end_date) desc, y.effective_start_date desc limit 1) x on true
    where a.person_id = ${pid} and a.assignment_type = 'STAFF'`;
  if (r.manager_person_id) {
    const [m] = await who(r.manager_person_id);
    return m ? { ...m, source: 'ASSIGNMENT' as const, position_name: null as string | null } : null;
  }
  if (!r.parent_position_id) return null;
  // holder(s) of the parent position who are active on the date
  const [h] = await sql`
    select a.person_id, a.assignment_number, trim(concat_ws(' ', x.first_name, x.last_name)) full_name,
      (select name from position_f p where p.id = ${r.parent_position_id} and ${asOf}::date between p.effective_start_date and p.effective_end_date) position_name
    from assignment a
    join assignment_f af on af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date
    join assignment_status_f st on st.id = af.assignment_status_id and ${asOf}::date between st.effective_start_date and st.effective_end_date
    left join lateral (select * from person_f y where y.id = a.person_id order by (${asOf}::date between y.effective_start_date and y.effective_end_date) desc, y.effective_start_date desc limit 1) x on true
    where a.assignment_type = 'STAFF' and af.position_id = ${r.parent_position_id} and st.system_status_code = 'ACTIVE' and a.person_id <> ${personId}
    order by a.original_start_date, a.assignment_number limit 1`;
  return h ? { person_id: h.person_id, assignment_number: h.assignment_number, full_name: h.full_name, source: 'POSITION' as const, position_name: h.position_name as string | null } : null;
}

export async function assignmentBase(personId: string, kind: PersonKind) {
  const [a] = await sql`select * from assignment where person_id = ${personId} and assignment_type = ${kind}`;
  return a as Row | undefined;
}

export async function academicYears(enterpriseId: string) {
  return sql`select * from academic_year where enterprise_id = ${enterpriseId} order by start_date desc`;
}

export async function academicYearOn(enterpriseId: string, date: string) {
  const [y] = await sql`select * from academic_year where enterprise_id = ${enterpriseId} and ${date}::date between start_date and end_date`;
  return y as Row | undefined;
}

/** Everything a student/staff assignment form needs. */
export async function assignmentFormOptions(u: SessionUser, kind: PersonKind, asOf: string) {
  const E = u.enterpriseId;
  const common = {
    reasons: await lookupOptions('ACTION_REASON', asOf),
    actions: (await refOptions(kind === 'STUDENT' ? 'student-actions' : 'staff-actions', E, asOf)).filter((o) => !o.inactive),
    statuses: await refOptions(kind === 'STUDENT' ? 'student-statuses' : 'staff-statuses', E, asOf),
    personTypes: await refOptions(kind === 'STUDENT' ? 'student-person-types' : 'staff-person-types', E, asOf),
  };
  if (kind === 'STUDENT') {
    const cls = await myClasses(u, asOf);
    return {
      ...common,
      classSections: cls.map((c) => ({ value: `${c.class_id}:${c.section_id}`, label: c.label })),
      grades: await refOptions('student-grades', E, asOf),
      houses: await refOptions('houses', E, asOf),
      clubs: await refOptions('clubs', E, asOf),
      communities: await refOptions('communities', E, asOf),
      years: (await academicYears(E)).map((y) => ({ value: String(y.id), label: y.name })),
      frequencies: (await lookupOptions('FEE_FREQUENCY', asOf)).filter((o) => o.value !== 'ONE_TIME'),
    };
  }
  return {
    ...common,
    bus: await refOptions('business-units', E, asOf),
    locations: await refOptions('locations', E, asOf),
    jobs: await refOptions('jobs', E, asOf),
    staffGrades: await refOptions('staff-grades', E, asOf),
    departments: await refOptions('departments', E, asOf),
    positions: await refOptions('positions', E, asOf),
    employmentTypes: await lookupOptions('EMPLOYMENT_TYPE', asOf),
    employmentCategories: await lookupOptions('EMPLOYMENT_CATEGORY', asOf),
    payrollStatuses: await lookupOptions('PAYROLL_STATUS', asOf),
  };
}

/** Branch -> BU on a date. */
export async function branchBusinessUnit(branchId: string, asOf: string) {
  const [r] = await sql`select business_unit_id from branch_f where id = ${branchId} and ${asOf}::date between effective_start_date and effective_end_date`;
  if (!r) throw new Error('Branch is not effective on this date.');
  return String(r.business_unit_id);
}

/** Resolve class -> branch -> BU -> LE on a date. */
export async function classHierarchy(classId: string, asOf: string) {
  const [r] = await sql`
    select cf.branch_id, cf.business_unit_id, bf.legal_employer_id from class_f cf
    join business_unit_f bf on bf.id = cf.business_unit_id and ${asOf}::date between bf.effective_start_date and bf.effective_end_date
    where cf.id = ${classId} and ${asOf}::date between cf.effective_start_date and cf.effective_end_date`;
  if (!r) throw new Error('Class is not effective on this date.');
  return r as { branch_id: string; business_unit_id: string; legal_employer_id: string };
}

export async function buLegalEmployer(buId: string, asOf: string) {
  const [r] = await sql`select legal_employer_id from business_unit_f where id = ${buId} and ${asOf}::date between effective_start_date and effective_end_date`;
  if (!r) throw new Error('Business unit is not effective on this date.');
  return r.legal_employer_id as string;
}

export async function actionInfo(actionId: string, asOf: string) {
  const [r] = await sql`select f.*, a.code from action a join action_f f on f.id = a.id and ${asOf}::date between f.effective_start_date and f.effective_end_date where a.id = ${actionId}`;
  if (!r) throw new Error('Action is not valid on this date.');
  return r;
}

export async function actionByType(enterpriseId: string, category: PersonKind, type: string, asOf: string) {
  const [r] = await sql`select a.id, f.assignment_status_id from action a join action_f f on f.id = a.id and ${asOf}::date between f.effective_start_date and f.effective_end_date
    where a.enterprise_id = ${enterpriseId} and f.person_category = ${category} and f.action_type_code = ${type} and f.active_flag = 'Y' order by a.id limit 1`;
  return r;
}

/**
 * Actions of a person category (optionally only hire-type or only non-hire) and
 * the action reasons valid for each action: reasons whose parent is the
 * action's type (or no parent) and whose tag is the category (or empty).
 * Reason options carry the action id as `parent`, so the form filters them.
 */
/** Actions + reasons: HIRE = hire / admission, REHIRE = rehire / re-admission, OTHER = everything else. */
export async function actionAndReasonOptions(enterpriseId: string, kind: PersonKind, which: 'HIRE' | 'OTHER' | 'REHIRE') {
  const acts = await sql`
    select a.id, f.name, f.action_type_code, f.effective_start_date, f.effective_end_date from action a
    join action_f f on f.id = a.id
    where a.enterprise_id = ${enterpriseId} and f.person_category = ${kind} and f.active_flag = 'Y'
      and ${which === 'OTHER' ? sql`f.action_type_code not in ('HIRE', 'REHIRE')` : sql`f.action_type_code = ${which}`}
    order by f.name`;
  const reasons = await sql`select lookup_code, meaning, parent_code, tag, start_date, end_date, display_seq from lookup_value
    where lookup_type = 'ACTION_REASON' and enabled_flag = 'Y' and (tag is null or tag = ${kind}) order by display_seq, meaning`;
  const actions = acts.map((x) => ({ value: String(x.id), label: x.name as string, start: x.effective_start_date as string, end: x.effective_end_date as string }));
  const reasonOpts: { value: string; label: string; start: string; end: string; parent: string }[] = [];
  for (const a of acts)
    for (const r of reasons)
      if (!r.parent_code || r.parent_code === a.action_type_code)
        reasonOpts.push({ value: r.lookup_code, label: r.meaning, start: r.start_date, end: r.end_date, parent: String(a.id) });
  return { actions, reasons: reasonOpts };
}

/**
 * Why a hired staff member / admitted student cannot be deleted (empty = can).
 * Deleting is meant for records entered by mistake: only the original hire /
 * admission version may exist and nothing may have been recorded against it.
 */
export async function deletionBlockers(personId: string, kind: PersonKind): Promise<string[]> {
  const [a] = await sql`select id from assignment where person_id = ${personId} and assignment_type = ${kind}`;
  if (!a) return ['No record found'];
  // students: only recorded payments block deletion – everything else is removed with the record
  if (kind === 'STUDENT') {
    const [r] = await sql`select count(*)::int n, string_agg(receipt_number, ', ' order by payment_date) receipts from fee_payment where person_id = ${personId}`;
    return r.n > 0 ? [`${r.n} fee payment(s) (receipt ${r.receipts})`] : [];
  }
  const checks: [string, any][] = [
    ['assignment change(s) after the hire', sql`select count(*) - 1 from assignment_f where id = ${a.id}`],
  ];
  if (kind === 'STAFF') {
    checks.push(['class incharge assignment(s)', sql`select count(*) from class_incharge where person_id = ${personId}`]);
    checks.push(['attendance record(s)', sql`select count(*) from staff_attendance where person_id = ${personId}`]);
    checks.push(['staff member(s) reporting to them', sql`select count(distinct id) from assignment_f where manager_person_id = ${personId}`]);
  } else {
    checks.push(['attendance record(s)', sql`select count(*) from student_attendance where person_id = ${personId}`]);
    checks.push(['fee payment(s)', sql`select count(*) from fee_payment where person_id = ${personId}`]);
    checks.push(['fee exception(s)', sql`select count(*) from fee_exemption e join fee_demand d on d.id = e.demand_id where d.person_id = ${personId}`]);
    checks.push(['exam entry(ies)', sql`select count(*) from exam_candidate where person_id = ${personId}`]);
    checks.push(['event entry(ies)', sql`select count(*) from event_participant where person_id = ${personId}`]);
    checks.push(['equipment sale(s)', sql`select count(*) from stock_txn where person_id = ${personId}`]);
  }
  const out: string[] = [];
  for (const [label, q] of checks) {
    const [r] = await sql`select (${q})::int n`;
    if (r.n > 0) out.push(`${r.n} ${label}`);
  }
  return out;
}
