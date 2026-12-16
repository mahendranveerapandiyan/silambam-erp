import 'server-only';
import { kickPush } from './push';
import { renderNote } from './notificationTemplates';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import { matchRule, type Facts } from './approvals';
import { managerOf } from './people';
import { todayISO, fmtDate } from './util';

/**
 * A notification. With `code` the title and message come from Configuration › Notification Messages
 * (lib/notificationCatalog), filled with `vars`; a message the school turned off is not sent.
 */
export type Note = { title?: string; body?: string | null; link?: string | null; category?: 'FYI' | 'APPROVAL' | 'INFO'; actor?: string | null; code?: string; vars?: Record<string, unknown> };

/** Send a notification (the bell) to users – each once. */
export async function notify(tx: Tx | typeof sql, enterpriseId: string, userIds: (string | number)[], n: Note) {
  const ids = [...new Set(userIds.map(String))].filter(Boolean);
  if (!ids.length) return 0;
  if (n.code) {
    const r = await renderNote(enterpriseId, n.code, { actor: n.actor ?? 'System', ...(n.vars ?? {}) });
    if (!r) return 0; // turned off
    n = { ...n, title: r.title, body: r.body };
  }
  for (const id of ids)
    await tx`insert into notification (enterprise_id, user_id, category, title, body, link, actor)
      values (${enterpriseId}, ${id}, ${n.category ?? 'FYI'}, ${n.title ?? ''}, ${n.body ?? null}, ${n.link ?? null}, ${n.actor ?? null})`;
  if (ids.length) kickPush(); // also to phones / browsers with notifications turned on
  return ids.length;
}

export async function unreadCount(userId: string) {
  const [r] = await sql`select count(*)::int n from notification where user_id = ${userId} and read_at is null`;
  return r.n as number;
}

/** "Changed by (role)" for FYI rules: the highest role the user holds. */
export function actorRole(u: SessionUser) {
  for (const r of ['ADMIN', 'ACCOUNTANT', 'INCHARGE', 'STAFF']) if (u.roles.includes(r)) return r;
  return u.roles[0] ?? null;
}

/** The facts FYI rules test about a student: placement on the date, who changed it and what. */
export async function studentFacts(db: Tx | typeof sql, personId: string, date = todayISO()) {
  const [a] = await db`select af.business_unit_id, af.branch_id, af.class_id, af.section_id, af.student_grade_id, af.academic_year_id
    from assignment a join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`;
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return { BUSINESS_UNIT: s(a?.business_unit_id), BRANCH: s(a?.branch_id), CLASS: s(a?.class_id), SECTION: s(a?.section_id), STUDENT_GRADE: s(a?.student_grade_id), ACADEMIC_YEAR: s(a?.academic_year_id) } as Facts;
}

/** Users who look after the student's class (and section) – the placement on the date, incharges current now. */
async function classIncharges(tx: Tx | typeof sql, personId: string, date: string) {
  const today = todayISO();
  return (await tx`select distinct ua.id from assignment a
      join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
      join class_incharge ci on ci.class_id = af.class_id and (ci.section_id is null or ci.section_id = af.section_id)
        and ci.end_date >= ${today}::date and ci.start_date <= greatest(${date}::date, ${today}::date)
      join user_account ua on ua.person_id = ci.person_id and ua.active_flag = 'Y'
      where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`).map((r) => String(r.id));
}

/**
 * FYI notifications (Approval Rules with the FYI outcome): the first matching rule of the process
 * names who is told – users, user groups, roles, areas of responsibility, the actor's manager or the
 * student's class incharge. The person who made the change is never told about it.
 */
export async function fyi(tx: Tx | typeof sql, u: SessionUser, process: 'STUDENT_ADDED' | 'STUDENT_UPDATED', p: { personId: string; date?: string; facts?: Facts; title: string; body?: string | null; link?: string | null }) {
  const date = p.date && p.date > todayISO() ? p.date : todayISO();
  const facts: Facts = { ...(await studentFacts(tx, p.personId, date)), ACTOR_ROLE: actorRole(u), ...(p.facts ?? {}) };
  const m = await matchRule(tx as Tx, u.enterpriseId, process, facts);
  if (!m || m.rule.outcome_code !== 'FYI') return 0;
  const E = u.enterpriseId, today = todayISO();
  let ids: string[] = [];
  for (const st of m.steps) {
    switch (st.approver_type) {
      case 'USER': ids.push(String(st.approver_ref)); break;
      case 'USER_GROUP':
        ids.push(...(await tx`select m.user_id id from user_group_member m join user_group g on g.id = m.group_id and g.active_flag = 'Y' join user_account ua on ua.id = m.user_id and ua.active_flag = 'Y'
          where m.group_id = ${st.approver_ref}`).map((r) => String(r.id))); break;
      case 'ROLE':
        ids.push(...(await tx`select ua.id from user_account ua join user_role ur on ur.user_id = ua.id where ua.enterprise_id = ${E} and ua.active_flag = 'Y' and ur.role_code = ${st.approver_ref}`).map((r) => String(r.id))); break;
      case 'AOR':
        ids.push(...(await tx`select distinct ua.id from area_of_responsibility r join user_account ua on ua.person_id = r.person_id and ua.active_flag = 'Y'
          where r.enterprise_id = ${E} and r.aor_type_code = ${st.approver_ref} and ${today}::date between r.start_date and r.end_date`).map((r) => String(r.id))); break;
      case 'MANAGER': {
        let person: string | null = u.personId ? String(u.personId) : null;
        for (let level = 1; person && level <= Number(st.approver_ref || 1); level++) { const mg = await managerOf(person, today); person = mg ? String(mg.person_id) : null; }
        if (person) ids.push(...(await tx`select id from user_account where person_id = ${person} and active_flag = 'Y'`).map((r) => String(r.id)));
        break;
      }
      case 'CLASS_INCHARGE': ids.push(...(await classIncharges(tx, p.personId, date))); break;
    }
  }
  ids = ids.filter((id) => id !== String(u.id));
  return notify(tx, E, ids, { title: p.title, body: p.body, link: p.link, category: 'FYI', actor: u.displayName });
}

const AREA: Record<string, string> = { PERSONAL: 'Personal details', CONTACTS: 'Contacts', IDENTIFICATION: 'Identification', PHOTO: 'Photo / ID card', ASSIGNMENT: 'Assignment (class / section / fees)', AOR: 'Responsibilities' };

/** "Student Details Changed" FYI – never fails the change itself. */
export async function studentChanged(u: SessionUser, personId: string, area: keyof typeof AREA | string, what: string) {
  try {
    const [p] = await sql`select trim(concat_ws(' ', f.first_name, f.last_name)) n, a.assignment_number no from person_f f left join assignment a on a.person_id = f.id and a.assignment_type = 'STUDENT'
      where f.id = ${personId} order by f.effective_start_date desc limit 1`;
    await fyi(sql, u, 'STUDENT_UPDATED', {
      personId, facts: { CHANGE_AREA: area },
      title: `Student changed: ${p?.n ?? personId}${p?.no ? ` (${p.no})` : ''}`,
      body: `${AREA[area] ?? area}: ${what} – by ${u.displayName}`, link: `/students/${personId}`,
    });
  } catch (e) { console.error('FYI notification failed', e); }
}

/** "Student Added" FYI inside the admission transaction (a savepoint, so it cannot undo the admission). */
export async function studentAdded(tx: Tx, u: SessionUser, personId: string, date: string, name: string, number: string) {
  try {
    await (tx as unknown as { savepoint: (f: (s: Tx) => Promise<unknown>) => Promise<unknown> }).savepoint((sp) => fyi(sp, u, 'STUDENT_ADDED', {
      personId, date, title: `New student: ${name} (${number})`, body: `Admitted from ${date} by ${u.displayName}`, link: `/students/${personId}`,
    }));
  } catch (e) { console.error('FYI notification failed', e); }
}

/**
 * Exam results published: each student (their own login and their parents' logins) is told their
 * result, and every class incharge is told the exam's results are out. Never fails the publish.
 */
export async function examPublished(u: SessionUser, exam: { id: string | number; name: string }, candidateIds: (string | number)[]) {
  try {
    if (!candidateIds.length) return;
    const E = u.enterpriseId;
    const cands = await sql`select c.person_id, c.result_code, c.percentage, c.grade_rating,
        (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
        (select meaning from lookup_value where lookup_type = 'EXAM_RESULT' and lookup_code = c.result_code) result_name
      from exam_candidate c where c.id in ${sql(candidateIds.map(String))}`;
    // students / parents are told by announceReleases (lib/examRelease) when each result becomes visible
    const pass = cands.filter((c) => c.result_code === 'PASS').length, fail = cands.filter((c) => c.result_code === 'FAIL').length;
    const incharges = (await sql`select distinct ua.id from user_account ua join user_role ur on ur.user_id = ua.id and ur.role_code = 'INCHARGE'
      where ua.enterprise_id = ${E} and ua.active_flag = 'Y' and ua.id <> ${u.id}`).map((r) => String(r.id));
    const [x] = await sql`select e.exam_date, (select meaning from lookup_value where lookup_type = 'EXAM_TYPE' and lookup_code = e.exam_type_code) exam_type from exam e where e.id = ${exam.id}`;
    await notify(sql, E, incharges, { category: 'INFO', code: 'EXAM_RESULTS_STAFF', vars: { exam_name: exam.name, exam_date: x?.exam_date ? fmtDate(x.exam_date) : '', exam_type: x?.exam_type, students: cands.length, passed: pass, failed: fail },
      link: `/exams/${exam.id}?tab=results`, actor: u.displayName });
  } catch (e) { console.error('Exam result notifications failed', e); }
}
