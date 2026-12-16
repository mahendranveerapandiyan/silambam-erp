import 'server-only';
import { sql } from './db';
import { defOf, renderTemplate, usesAny, STUDENT_FIELDS } from './notificationCatalog';
import { fmtDate, todayISO } from './util';

/* The school's wording of each automatic notification (Configuration › Notification Messages). */

type Tpl = { title_tpl: string; body_tpl: string; enabled_flag: string };
const cache = new Map<string, { at: number; rows: Map<string, Tpl> }>();
export const clearTemplateCache = () => cache.clear();

async function templates(enterpriseId: string) {
  const c = cache.get(enterpriseId);
  if (c && Date.now() - c.at < 30_000) return c.rows;
  const rows = new Map((await sql`select code, title_tpl, body_tpl, enabled_flag from notification_template where enterprise_id = ${enterpriseId}`).map((r) => [r.code as string, r as unknown as Tpl]));
  cache.set(enterpriseId, { at: Date.now(), rows });
  return rows;
}

export async function templateFor(enterpriseId: string, code: string) {
  const d = defOf(code);
  if (!d) return null;
  const t = (await templates(enterpriseId)).get(code);
  return { def: d, title: t?.title_tpl ?? d.title, body: t?.body_tpl ?? d.body, enabled: (t?.enabled_flag ?? 'Y') === 'Y', custom: !!t };
}

/** A student's details for the student fields (only when the message uses them). */
async function studentValues(personId: string | number) {
  const [r] = await sql`select a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) student_name,
      (select name from class_f f where f.id = af.class_id order by f.effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = af.section_id order by f.effective_start_date desc limit 1) section_name,
      (select name from branch_f f where f.id = af.branch_id order by f.effective_start_date desc limit 1) branch_name,
      (select name from student_grade_f f where f.id = af.student_grade_id order by f.effective_start_date desc limit 1) grade_name,
      (select name from person_contact c where c.person_id = a.person_id and c.relationship_code = 'FATHER' order by primary_flag desc, id limit 1) father_name,
      (select name from person_contact c where c.person_id = a.person_id and c.relationship_code = 'MOTHER' order by primary_flag desc, id limit 1) mother_name
    from assignment a left join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STUDENT' order by a.id desc limit 1`;
  if (!r) return {};
  return { student_name: r.student_name, student_number: r.assignment_number, class: r.class_name, section: r.section_name, branch: r.branch_name, grade: r.grade_name, father_name: r.father_name, mother_name: r.mother_name };
}

let school = new Map<string, string>();
/** Title and message for a notification, or null when the school turned it off. */
export async function renderNote(enterpriseId: string, code: string, vars: Record<string, unknown>) {
  const t = await templateFor(enterpriseId, code);
  if (!t) return null;
  if (!t.enabled) return null;
  if (!school.has(enterpriseId)) { const [e] = await sql`select coalesce(short_name, name) n from enterprise where id = ${enterpriseId}`; school = new Map(school).set(enterpriseId, e?.n ?? ''); }
  let vals: Record<string, unknown> = { school_name: school.get(enterpriseId), today: fmtDate(todayISO()), ...vars };
  const missing = STUDENT_FIELDS.map((f) => f.key).filter((k) => vals[k] === undefined);
  if (t.def.student && vars.person_id && missing.length && usesAny([t.title, t.body], missing)) vals = { ...(await studentValues(vars.person_id as string)), ...vals };
  return { title: renderTemplate(t.title, vals) || t.def.label, body: renderTemplate(t.body, vals) || null };
}
