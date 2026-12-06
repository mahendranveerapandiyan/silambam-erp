import 'server-only';
import crypto from 'crypto';
import { sql, type Tx } from './db';
import { todayISO } from './util';

/*
 * Siblings of a student. A sibling is either another student of the school (linked both ways,
 * so each profile lists the other) or someone studying elsewhere (name, date of birth, school,
 * standard). Linking a student also links that student's other siblings at the school.
 * The parents of a linked sibling are copied onto the new student and the new student is added
 * to the sibling's parent login.
 */

export type SiblingRow = { person_id: string | null; name: string | null; date_of_birth: string | null; gender_code: string | null; school_name: string | null; standard: string | null };
export type Siblings = { answered: boolean; has: boolean; rows: SiblingRow[] };

const txt = (v: FormDataEntryValue | undefined) => (typeof v === 'string' ? v.trim() : '') || null;

/** sb_has (Y/N), then sb_link (students of the school) and rows of sb_name / sb_dob / sb_gender / sb_school / sb_standard. */
export function readSiblings(fd: FormData): Siblings {
  const has = fd.get('sb_has');
  if (has !== 'Y') return { answered: has === 'N', has: false, rows: [] };
  const names = fd.getAll('sb_name'), dobs = fd.getAll('sb_dob'), gen = fd.getAll('sb_gender'), sch = fd.getAll('sb_school'), std = fd.getAll('sb_standard');
  const rows: SiblingRow[] = [];
  for (const pid of new Set(fd.getAll('sb_link').map((v) => txt(v)).filter(Boolean) as string[]))
    rows.push({ person_id: pid, name: null, date_of_birth: null, gender_code: null, school_name: null, standard: null });
  for (let i = 0; i < names.length; i++) {
    const name = txt(names[i]);
    const any = [dobs[i], sch[i], std[i]].some((v) => txt(v));
    if (!name && !any) continue;
    if (!name) throw new Error('Siblings: every sibling needs a name');
    const dob = txt(dobs[i]);
    if (dob && dob > todayISO()) throw new Error(`Siblings: the date of birth of ${name} is in the future`);
    rows.push({ person_id: null, name, date_of_birth: dob, gender_code: txt(gen[i]), school_name: txt(sch[i]), standard: txt(std[i]) });
  }
  return { answered: true, has: true, rows };
}

/** Linked siblings at the school (ids). */
export const linkedIds = (s: Siblings | undefined | null) => (s?.rows ?? []).filter((r) => r.person_id).map((r) => String(r.person_id));

async function link(tx: Tx, a: string, b: string, by: string) {
  if (a === b) return;
  await tx`insert into person_sibling (person_id, sibling_person_id, created_by) values (${a}, ${b}, ${by}) on conflict (person_id, sibling_person_id) where sibling_person_id is not null do nothing`;
  await tx`insert into person_sibling (person_id, sibling_person_id, created_by) values (${b}, ${a}, ${by}) on conflict (person_id, sibling_person_id) where sibling_person_id is not null do nothing`;
}

/** Replace a student's siblings with the rows given (links are kept both ways). */
export async function saveSiblings(tx: Tx, personId: string, s: Siblings, by: string) {
  const keep = linkedIds(s);
  for (const id of keep) {
    const [ok] = await tx`select 1 from assignment where person_id = ${id} and assignment_type = 'STUDENT'`;
    if (!ok) throw new Error('Siblings: the chosen student was not found');
  }
  // links that are no longer there are removed on both sides
  const gone = await tx`delete from person_sibling where person_id = ${personId} and sibling_person_id is not null ${keep.length ? tx`and sibling_person_id not in ${tx(keep)}` : tx``} returning sibling_person_id`;
  if (gone.length) await tx`delete from person_sibling where person_id in ${tx(gone.map((g) => g.sibling_person_id))} and sibling_person_id = ${personId}`;
  await tx`delete from person_sibling where person_id = ${personId} and sibling_person_id is null`;
  for (const id of keep) {
    await link(tx, personId, id, by);
    // the sibling's other brothers and sisters at the school are siblings too
    for (const o of await tx`select sibling_person_id from person_sibling where person_id = ${id} and sibling_person_id is not null`) await link(tx, personId, String(o.sibling_person_id), by);
  }
  for (const [i, r] of s.rows.filter((r) => !r.person_id).entries())
    await tx`insert into person_sibling ${tx({ person_id: personId, name: r.name, date_of_birth: r.date_of_birth, gender_code: r.gender_code, school_name: r.school_name, standard: r.standard, seq: i + 1, created_by: by })}`;
}

/** A student's siblings for display / editing. */
export async function loadSiblings(personId: string, asOf = todayISO()) {
  return sql`
    select s.id, s.sibling_person_id, s.seq,
      coalesce(s.name, (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f f where f.id = s.sibling_person_id order by (${asOf}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1)) name,
      coalesce(s.date_of_birth, (select date_of_birth from person where id = s.sibling_person_id)) date_of_birth,
      coalesce(s.gender_code, (select gender_code from person_f f where f.id = s.sibling_person_id order by f.effective_start_date desc limit 1)) gender_code,
      s.school_name, s.standard, a.assignment_number,
      (select c.name || coalesce(' › ' || se.name, '') from assignment_f af left join class_f c on c.id = af.class_id and ${asOf}::date between c.effective_start_date and c.effective_end_date
         left join section_f se on se.id = af.section_id and ${asOf}::date between se.effective_start_date and se.effective_end_date
         where af.id = a.id order by (${asOf}::date between af.effective_start_date and af.effective_end_date) desc, af.effective_start_date desc limit 1) class_name,
      (select st.system_status_code from assignment_f af join assignment_status_f st on st.id = af.assignment_status_id and ${asOf}::date between st.effective_start_date and st.effective_end_date
         where af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date) status_code
    from person_sibling s left join assignment a on a.person_id = s.sibling_person_id and a.assignment_type = 'STUDENT'
    where s.person_id = ${personId} order by s.sibling_person_id is null, s.seq, s.id`;
}

/** The parent login of any of these students (the first active one found). */
export async function siblingParentLogin(tx: Tx, studentIds: string[]) {
  if (!studentIds.length) return null;
  const [r] = await tx`select ua.id, ua.username from user_account ua join user_student_access x on x.user_id = ua.id join user_role r on r.user_id = ua.id and r.role_code = 'PARENT'
    where x.person_id in ${tx(studentIds)} and ua.active_flag = 'Y' order by ua.id limit 1`;
  return r ? { id: String(r.id), username: String(r.username) } : null;
}

/** 10-digit mobile number from what was typed (+91 / 0 prefixes and spaces removed). */
export function mobileUsername(phone: string | null | undefined) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? d : null;
}

/** A temporary password that is easy to read out (no 0/O, 1/l). */
export function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8), (b) => abc[b % abc.length]).join('');
}

/** Students matching a search (number, person number, name or a parent's mobile) with their parents – for the sibling picker. */
export async function searchStudents(enterpriseId: string, q: string, asOf = todayISO()) {
  const like = `%${q.trim()}%`;
  const digits = q.replace(/\D/g, '');
  const rows = await sql`
    select a.person_id, p.person_number, a.assignment_number, p.date_of_birth,
      (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f f where f.id = a.person_id order by (${asOf}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1) full_name,
      (select gender_code from person_f f where f.id = a.person_id order by f.effective_start_date desc limit 1) gender_code,
      (select c.name || coalesce(' › ' || se.name, '') from assignment_f af left join class_f c on c.id = af.class_id and ${asOf}::date between c.effective_start_date and c.effective_end_date
         left join section_f se on se.id = af.section_id and ${asOf}::date between se.effective_start_date and se.effective_end_date
         where af.id = a.id order by (${asOf}::date between af.effective_start_date and af.effective_end_date) desc, af.effective_start_date desc limit 1) class_name,
      (select st.system_status_code from assignment_f af join assignment_status_f st on st.id = af.assignment_status_id and ${asOf}::date between st.effective_start_date and st.effective_end_date
         where af.id = a.id and ${asOf}::date between af.effective_start_date and af.effective_end_date) status_code
    from assignment a join person p on p.id = a.person_id
    where a.enterprise_id = ${enterpriseId} and a.assignment_type = 'STUDENT' and (
      a.assignment_number ilike ${like} or p.person_number ilike ${like}
      or exists (select 1 from person_f f where f.id = a.person_id and concat_ws(' ', f.first_name, f.middle_name, f.last_name) ilike ${like})
      ${digits.length >= 6 ? sql`or exists (select 1 from person_contact c where c.person_id = a.person_id and regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g') like ${'%' + digits + '%'})` : sql``})
    order by a.assignment_number limit 8`;
  const ids = rows.map((r) => String(r.person_id));
  const contacts = ids.length ? await sql`select person_id, relationship_code, name, phone, email, occupation, primary_flag from person_contact where person_id in ${sql(ids)} order by primary_flag desc, id` : [];
  const logins = ids.length ? await sql`select x.person_id, ua.username from user_account ua join user_student_access x on x.user_id = ua.id join user_role r on r.user_id = ua.id and r.role_code = 'PARENT'
    where x.person_id in ${sql(ids)} and ua.active_flag = 'Y' order by ua.id` : [];
  return rows.map((r) => ({
    person_id: String(r.person_id), person_number: r.person_number as string, assignment_number: r.assignment_number as string, name: r.full_name as string,
    date_of_birth: r.date_of_birth as string | null, gender_code: r.gender_code as string | null, class_name: r.class_name as string | null, status_code: r.status_code as string | null,
    parents: contacts.filter((c) => String(c.person_id) === String(r.person_id)).map((c) => ({ relationship_code: c.relationship_code, name: c.name, phone: c.phone, email: c.email, occupation: c.occupation, primary_flag: c.primary_flag })),
    parent_login: (logins.find((l) => String(l.person_id) === String(r.person_id))?.username as string | undefined) ?? null,
  }));
}
