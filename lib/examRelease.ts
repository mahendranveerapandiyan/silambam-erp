import 'server-only';
import { sql, type Row } from './db';
import { notify } from './notifications';
import { fmtDate } from './util';

/*
 * When an exam's results and marksheets become visible to students and parents (portal, notifications,
 * progress cards). Rules are per part of the school; for each student the most specific matching rule wins.
 * Without a rule results show as soon as they are published and marksheets are not shown.
 * A rule without a date keeps them hidden until a date is set.
 */

export type ReleaseType = 'RESULT' | 'MARKSHEET';
export const LEVELS: [string, string][] = [
  ['SECTION', 'Section'], ['CLASS', 'Class'], ['GRADE', 'Grade'], ['BRANCH', 'Branch'], ['BU', 'Business unit'], ['LE', 'Legal employer'], ['ENTERPRISE', 'Whole school'],
];
const RANK = new Map(LEVELS.map(([k], i) => [k, i]));

type Org = { exam_id: string; published: boolean; le: string | null; bu: string | null; br: string | null; cl: string | null; se: string | null; gr: string | null };
export type Visibility = { visible: boolean; from: Date | null; rule: Row | null };

/** Where each candidate was on the exam date (legal employer, business unit, branch, class, section) and the grade they sat. */
async function orgOf(candidateIds: string[]) {
  if (!candidateIds.length) return new Map<string, Org>();
  const rows = await sql`select c.id, c.exam_id, c.published_flag, c.current_grade_id gr, af.business_unit_id bu, af.branch_id br, af.class_id cl, af.section_id se,
      coalesce(af.legal_employer_id, (select legal_employer_id from business_unit_f b where b.id = af.business_unit_id order by (e.exam_date between b.effective_start_date and b.effective_end_date) desc, b.effective_start_date desc limit 1)) le
    from exam_candidate c join exam e on e.id = c.exam_id
    left join assignment_f af on af.id = c.assignment_id and e.exam_date between af.effective_start_date and af.effective_end_date
    where c.id in ${sql(candidateIds)}`;
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return new Map(rows.map((r) => [String(r.id), { exam_id: String(r.exam_id), published: r.published_flag === 'Y', le: s(r.le), bu: s(r.bu), br: s(r.br), cl: s(r.cl), se: s(r.se), gr: s(r.gr) }]));
}

const matches = (rule: Row, o: Org) => {
  const id = rule.scope_id === null ? null : String(rule.scope_id);
  switch (rule.scope_level) {
    case 'ENTERPRISE': return true;
    case 'LE': return id === o.le;
    case 'BU': return id === o.bu;
    case 'BRANCH': return id === o.br;
    case 'GRADE': return id === o.gr;
    case 'CLASS': return id === o.cl;
    case 'SECTION': return id === o.se;
  }
  return false;
};

function decide(rules: Row[], o: Org, type: ReleaseType, now: Date): Visibility {
  if (!o.published) return { visible: false, from: null, rule: null };
  const rule = rules.filter((r) => r.release_type === type && matches(r, o)).sort((a, b) => RANK.get(a.scope_level)! - RANK.get(b.scope_level)!)[0] ?? null;
  if (!rule) return type === 'RESULT' ? { visible: true, from: null, rule: null } : { visible: false, from: null, rule: null };
  const from = rule.visible_from ? new Date(rule.visible_from) : null;
  return { visible: !!from && from <= now, from, rule };
}

/** Result and marksheet visibility for candidates (a marksheet is never shown before its result). */
export async function visibility(candidateIds: (string | number)[], now = new Date()) {
  const ids = candidateIds.map(String);
  const org = await orgOf(ids);
  const exams = [...new Set([...org.values()].map((o) => o.exam_id))];
  const rules = exams.length ? await sql`select * from exam_release where exam_id in ${sql(exams)}` : [];
  const out = new Map<string, { result: Visibility; marksheet: Visibility }>();
  for (const id of ids) {
    const o = org.get(id);
    if (!o) continue;
    const mine = rules.filter((r) => String(r.exam_id) === o.exam_id);
    const result = decide(mine, o, 'RESULT', now);
    const ms = decide(mine, o, 'MARKSHEET', now);
    out.set(id, { result, marksheet: { ...ms, visible: ms.visible && result.visible } });
  }
  return out;
}

/** Parts of the school the exam's students belong to – the choices for a rule. */
export async function scopeOptions(exam: Row) {
  const nm = (t: string, col: string) => sql`(select name from ${sql(t)} f where f.id = ${sql.unsafe(col)} order by (${exam.exam_date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1)`;
  const rows = await sql`select distinct af.business_unit_id bu, af.branch_id br, af.class_id cl, af.section_id se, c.current_grade_id gr,
      coalesce(af.legal_employer_id, (select legal_employer_id from business_unit_f b where b.id = af.business_unit_id order by b.effective_start_date desc limit 1)) le
    from exam_candidate c left join assignment_f af on af.id = c.assignment_id and ${exam.exam_date}::date between af.effective_start_date and af.effective_end_date
    where c.exam_id = ${exam.id}`;
  const uniq = (k: string) => [...new Set(rows.map((r) => r[k]).filter((v) => v !== null).map(String))];
  const named = async (ids: string[], t: string) => ids.length ? (await sql`select x.id, ${nm(t, 'x.id')} name from unnest(${ids}::bigint[]) x(id)`).map((r) => ({ id: String(r.id), name: (r.name as string) ?? r.id })) : [];
  const sections = uniq('se').length ? await sql`select x.id, ${nm('section_f', 'x.id')} name, (select ${nm('class_f', 'sf.class_id')} from section_f sf where sf.id = x.id order by sf.effective_start_date desc limit 1) class_name
      from unnest(${uniq('se')}::bigint[]) x(id)` : [];
  const opts: Record<string, { id: string; name: string }[]> = {
    LE: await named(uniq('le'), 'legal_employer_f'), BU: await named(uniq('bu'), 'business_unit_f'), BRANCH: await named(uniq('br'), 'branch_f'),
    GRADE: await named(uniq('gr'), 'student_grade_f'), CLASS: await named(uniq('cl'), 'class_f'),
    SECTION: sections.map((r) => ({ id: String(r.id), name: `${r.class_name ? `${r.class_name} › ` : ''}${r.name ?? r.id}` })),
  };
  for (const k of Object.keys(opts)) opts[k].sort((a, b) => a.name.localeCompare(b.name));
  return opts;
}

/** The rules of an exam with the name of the part of the school each is for. */
export async function rulesOf(exam: Row) {
  const opts = await scopeOptions(exam);
  const rows = await sql`select * from exam_release where exam_id = ${exam.id}`;
  const label = (r: Row) => r.scope_level === 'ENTERPRISE' ? 'Whole school' : opts[r.scope_level]?.find((o) => o.id === String(r.scope_id))?.name ?? `#${r.scope_id}`;
  return rows.map((r) => ({ ...r, scope_name: label(r) }) as Row).sort((a, b) => RANK.get(b.scope_level)! - RANK.get(a.scope_level)! || String(a.scope_name).localeCompare(String(b.scope_name)) || String(a.release_type).localeCompare(String(b.release_type)));
}

async function usersOf(personId: string | number) {
  return (await sql`select id from user_account where person_id = ${personId} and active_flag = 'Y'
    union select a.user_id from user_student_access a join user_account ua on ua.id = a.user_id and ua.active_flag = 'Y' where a.person_id = ${personId}`).map((r) => String(r.id));
}

/**
 * Tell students / parents about results and marksheets that have become visible and were not announced yet.
 * Called on publishing and, throttled, on page loads (so a release date in the future is announced when it comes).
 */
export async function announceReleases(onlyExamId?: string | number, actor = 'School') {
  const due = await sql`select c.id, c.person_id, c.exam_id, c.result_code, c.percentage, c.grade_rating, c.total_marks, c.result_notified_at, c.marksheet_notified_at, e.name exam_name, e.enterprise_id, e.exam_date,
      (select meaning from lookup_value where lookup_type = 'EXAM_TYPE' and lookup_code = e.exam_type_code) exam_type,
      (select sum(es.max_marks) from exam_subject es where es.exam_id = c.exam_id and (es.grade_id is null or es.grade_id = c.current_grade_id)
        and (es.optional_flag = 'N' or exists (select 1 from exam_candidate_subject x where x.candidate_id = c.id and x.exam_subject_id = es.id))) max_total,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select meaning from lookup_value where lookup_type = 'EXAM_RESULT' and lookup_code = c.result_code) result_name
    from exam_candidate c join exam e on e.id = c.exam_id
    where c.published_flag = 'Y' and (c.result_notified_at is null or (c.marksheet_notified_at is null and exists (select 1 from exam_release r where r.exam_id = c.exam_id and r.release_type = 'MARKSHEET')))
      ${onlyExamId ? sql`and c.exam_id = ${onlyExamId}` : sql``}`;
  if (!due.length) return 0;
  const vis = await visibility(due.map((c) => String(c.id)));
  const ev = (c: Row) => ({ person_id: c.person_id, student_name: c.full_name, exam_name: c.exam_name, exam_date: fmtDate(c.exam_date), exam_type: c.exam_type });
  let n = 0;
  for (const c of due) {
    const v = vis.get(String(c.id));
    if (!v) continue;
    const users = await usersOf(c.person_id);
    if (!c.result_notified_at && v.result.visible) {
      await notify(sql, c.enterprise_id, users, { category: 'INFO', code: 'EXAM_RESULT', vars: { ...ev(c), result: c.result_name ?? c.result_code, percentage: c.percentage === null ? null : Number(c.percentage),
        rating: c.grade_rating, total: c.total_marks === null ? null : Number(c.total_marks), max_total: c.max_total === null ? null : Number(c.max_total) }, link: `/portal?s=${c.person_id}`, actor });
      await sql`update exam_candidate set result_notified_at = now() where id = ${c.id}`;
      n++;
    }
    if (!c.marksheet_notified_at && v.marksheet.visible) {
      await notify(sql, c.enterprise_id, users, { category: 'INFO', code: 'EXAM_MARKSHEET', vars: { ...ev(c), result: c.result_name ?? c.result_code }, link: `/print/my-marksheet/${c.id}`, actor });
      await sql`update exam_candidate set marksheet_notified_at = now() where id = ${c.id}`;
      n++;
    }
  }
  return n;
}

let lastRun = 0;
/** Throttled (every 5 minutes) check for results / marksheets whose release time has come. */
export async function maybeAnnounceReleases() {
  if (Date.now() - lastRun < 5 * 60 * 1000) return;
  lastRun = Date.now();
  try { await announceReleases(); } catch (e) { console.error('Release notifications failed', e); }
}
