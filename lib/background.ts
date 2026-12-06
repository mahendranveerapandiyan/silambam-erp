import 'server-only';
import { sql, type Tx } from './db';
import { readBill } from './attachments';

/*
 * A person's background: a student's school details, a staff member's previous work experience
 * and education. Read from the hire form or a profile tab; files kept as base64 so the data can
 * also travel inside an approval request (admission / hire for approval).
 */

type File64 = { mime: string; name: string | null; b64: string } | null;
export type SchoolRow = { id: string | null; school_name: string; address: string | null; medium_code: string | null; board_code: string | null; standard: string | null;
  total_marks: number | null; obtained_marks: number | null; tc_number: string | null; tc_file: File64 };
export type ExperienceRow = { id: string | null; company_name: string; address: string | null; designation: string | null; from_date: string; to_date: string; exp_file: File64; offer_file: File64 };
export type EducationRow = { id: string | null; level_code: string; course: string | null; institution: string; board_university: string | null; year_of_passing: number | null; score: string | null; cert_file: File64 };
export type Background = { schools?: SchoolRow[]; school?: SchoolRow | null; experience?: ExperienceRow[]; education?: EducationRow[]; deleteDocs?: string[] };

const file64 = async (f: FormDataEntryValue | null | undefined): Promise<File64> => {
  const d = await readBill(f ?? null);
  return d ? { mime: d.mime, name: d.name ?? null, b64: d.data.toString('base64') } : null;
};
const num = (v: string | undefined) => (v === undefined || v === '' ? null : Number(v));
const txt = (v: string | undefined) => (v ?? '').trim() || null;

/** Years between two dates, e.g. 2.5 → "2 yrs 6 mos". */
export function yearsBetween(from: string, to: string) {
  const a = new Date(`${String(from).slice(0, 10)}T00:00:00Z`), b = new Date(`${String(to).slice(0, 10)}T00:00:00Z`); b.setUTCDate(b.getUTCDate() + 1); // the to date is a worked day
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  return Math.max(months, 0) / 12;
}
export const yearsLabel = (y: number) => { const m = Math.round(y * 12); return `${Math.floor(m / 12)} yr${Math.floor(m / 12) === 1 ? '' : 's'}${m % 12 ? ` ${m % 12} mo${m % 12 === 1 ? '' : 's'}` : ''}`; };

/** Reads the sections present in a form (sc_* school, ex_* experience, ed_* education); checks them. */
export async function readBackground(fd: FormData, parts: { school?: boolean; experience?: boolean; education?: boolean }): Promise<Background> {
  const g = (k: string) => fd.getAll(k).map((v) => (typeof v === 'string' ? v : ''));
  const files = (k: string) => fd.getAll(k);
  const out: Background = { deleteDocs: fd.getAll('doc_del').map(String).filter(Boolean) };
  if (parts.school) {
    const [id, nm, ad, me, bo, st, tt, ob, tc] = [g('sc_id'), g('sc_name'), g('sc_address'), g('sc_medium'), g('sc_board'), g('sc_standard'), g('sc_total'), g('sc_obtained'), g('sc_tc')];
    const sf = files('sc_file');
    out.schools = [];
    for (let i = 0; i < nm.length; i++) {
      const name = txt(nm[i]);
      const anything = [ad[i], st[i], tt[i], ob[i], tc[i]].some((v) => txt(v));
      if (!name && !anything) continue;
      if (!name) throw new Error('School details: every row needs the school name');
      const total = num(tt[i]), obtained = num(ob[i]);
      if (total !== null && !(total > 0)) throw new Error(`${name}: total marks must be more than 0`);
      if (obtained !== null && (obtained < 0 || (total !== null && obtained > total))) throw new Error(`${name}: obtained marks cannot be more than the total marks`);
      out.schools.push({ id: txt(id[i]), school_name: name, address: txt(ad[i]), medium_code: txt(me[i]), board_code: txt(bo[i]), standard: txt(st[i]),
        total_marks: total, obtained_marks: obtained, tc_number: txt(tc[i]), tc_file: await file64(sf[i]) });
    }
  }
  if (parts.experience) {
    const [id, co, ad, de, fr, to] = [g('ex_id'), g('ex_company'), g('ex_address'), g('ex_designation'), g('ex_from'), g('ex_to')];
    const [ef, of] = [files('ex_exp_file'), files('ex_offer_file')];
    out.experience = [];
    for (let i = 0; i < co.length; i++) {
      if (!txt(co[i]) && !fr[i] && !to[i]) continue;
      if (!txt(co[i])) throw new Error('Work experience: every row needs the company name');
      if (!fr[i] || !to[i]) throw new Error(`Work experience at ${co[i]}: enter the from and to dates`);
      if (to[i] < fr[i]) throw new Error(`Work experience at ${co[i]}: the to date is before the from date`);
      out.experience.push({ id: txt(id[i]), company_name: co[i].trim(), address: txt(ad[i]), designation: txt(de[i]), from_date: fr[i], to_date: to[i], exp_file: await file64(ef[i]), offer_file: await file64(of[i]) });
    }
  }
  if (parts.education) {
    const [id, lv, co, ins, bo, yr, sc] = [g('ed_id'), g('ed_level'), g('ed_course'), g('ed_institution'), g('ed_board'), g('ed_year'), g('ed_score')];
    const cf = files('ed_file');
    out.education = [];
    for (let i = 0; i < lv.length; i++) {
      if (!lv[i] && !txt(ins[i])) continue;
      if (!lv[i] || !txt(ins[i])) throw new Error('Education: every row needs the level and the school / college');
      const y = num(yr[i]);
      if (y !== null && !(Number.isInteger(y) && y >= 1950 && y <= new Date().getFullYear() + 1)) throw new Error(`Education: ${y} is not a valid year of passing`);
      out.education.push({ id: txt(id[i]), level_code: lv[i], course: txt(co[i]), institution: ins[i].trim(), board_university: txt(bo[i]), year_of_passing: y, score: txt(sc[i]), cert_file: await file64(cf[i]) });
    }
  }
  return out;
}

async function putDoc(tx: Tx, personId: string, refTable: string, refId: string, kind: string, f: File64, by: string) {
  if (!f) return;
  await tx`delete from person_document where person_id = ${personId} and ref_table = ${refTable} and ref_id = ${refId} and doc_kind = ${kind}`; // a new file replaces the old one
  await tx`insert into person_document (person_id, ref_table, ref_id, doc_kind, file_name, mime, data, created_by)
    values (${personId}, ${refTable}, ${refId}, ${kind}, ${f.name}, ${f.mime}, ${Buffer.from(f.b64, 'base64')}, ${by})`;
}

/** Saves the sections that were read: rows not sent any more are removed (with their documents). */
export async function saveBackground(tx: Tx, personId: string, b: Background, by: string) {
  if (b.deleteDocs?.length) await tx`delete from person_document where person_id = ${personId} and id in ${tx(b.deleteDocs)}`;
  const schools = b.schools ?? (b.school === undefined ? undefined : b.school ? [b.school] : []); // older requests carry one school
  if (schools) {
    const keep = schools.map((r) => r.id).filter(Boolean) as string[];
    const gone = await tx`delete from person_school where person_id = ${personId} ${keep.length ? tx`and id not in ${tx(keep)}` : tx``} returning id`;
    if (gone.length) await tx`delete from person_document where ref_table = 'person_school' and ref_id in ${tx(gone.map((r) => r.id))}`;
    for (const [i, s] of schools.entries()) {
      const v = { school_name: s.school_name, address: s.address, medium_code: s.medium_code, board_code: s.board_code, standard: s.standard, total_marks: s.total_marks, obtained_marks: s.obtained_marks, tc_number: s.tc_number, seq: i + 1 };
      let id = s.id;
      if (id && (await tx`update person_school set ${tx(v)} where id = ${id} and person_id = ${personId} returning id`).length) { /* updated */ }
      else id = String((await tx`insert into person_school ${tx({ ...v, person_id: personId, created_by: by })} returning id`)[0].id);
      await putDoc(tx, personId, 'person_school', id!, 'TC', s.tc_file, by);
    }
  }
  if (b.experience) {
    const keep = b.experience.map((r) => r.id).filter(Boolean) as string[];
    const gone = await tx`delete from person_experience where person_id = ${personId} ${keep.length ? tx`and id not in ${tx(keep)}` : tx``} returning id`;
    if (gone.length) await tx`delete from person_document where ref_table = 'person_experience' and ref_id in ${tx(gone.map((r) => r.id))}`;
    for (const [i, r] of b.experience.entries()) {
      const v = { company_name: r.company_name, address: r.address, designation: r.designation, from_date: r.from_date, to_date: r.to_date, seq: i + 1 };
      let id = r.id;
      if (id && (await tx`update person_experience set ${tx(v)} where id = ${id} and person_id = ${personId} returning id`).length) { /* updated */ }
      else id = String((await tx`insert into person_experience ${tx({ ...v, person_id: personId, created_by: by })} returning id`)[0].id);
      await putDoc(tx, personId, 'person_experience', id!, 'EXPERIENCE_LETTER', r.exp_file, by);
      await putDoc(tx, personId, 'person_experience', id!, 'OFFER_LETTER', r.offer_file, by);
    }
  }
  if (b.education) {
    const keep = b.education.map((r) => r.id).filter(Boolean) as string[];
    const gone = await tx`delete from person_education where person_id = ${personId} ${keep.length ? tx`and id not in ${tx(keep)}` : tx``} returning id`;
    if (gone.length) await tx`delete from person_document where ref_table = 'person_education' and ref_id in ${tx(gone.map((r) => r.id))}`;
    for (const [i, r] of b.education.entries()) {
      const v = { level_code: r.level_code, course: r.course, institution: r.institution, board_university: r.board_university, year_of_passing: r.year_of_passing, score: r.score, seq: i + 1 };
      let id = r.id;
      if (id && (await tx`update person_education set ${tx(v)} where id = ${id} and person_id = ${personId} returning id`).length) { /* updated */ }
      else id = String((await tx`insert into person_education ${tx({ ...v, person_id: personId, created_by: by })} returning id`)[0].id);
      await putDoc(tx, personId, 'person_education', id!, 'CERTIFICATE', r.cert_file, by);
    }
  }
}

/** What a profile tab / form needs to show the sections again. */
export async function loadBackground(personId: string) {
  const schools = await sql`select * from person_school where person_id = ${personId} order by seq, id`;
  const experience = await sql`select * from person_experience where person_id = ${personId} order by seq, from_date`;
  const education = await sql`select * from person_education where person_id = ${personId} order by seq, id`;
  const docs = await sql`select id, ref_table, ref_id, doc_kind, file_name from person_document where person_id = ${personId} order by id`;
  return { schools, experience, education, docs };
}
