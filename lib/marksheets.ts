import 'server-only';
import sharp from 'sharp';
import { sql, type Row } from './db';
import { can, type SessionUser } from './auth';
import { studentScopeSql } from './scope';
import { activeFields, fieldDisplay } from './fields';
import { gradingBands, ratingFor } from './examSetup';
import { fmtDate, todayISO, ageOn } from './util';
import { sanitize, FONTS, customFont, type Element, type MarksheetData, type FontOpt } from './marksheetLayout';

/*
 * Marksheets: an uploaded page design per template, filled in for each candidate of an exam
 * whose result is published. Each candidate gets one marksheet number the first time it is
 * printed; reprints (with any template) keep it.
 */

export const managesTemplates = (u: SessionUser) => can(u, 'CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
/** Exam administrators print for everyone; others for the students they look after. */
export const printsAll = (u: SessionUser) => can(u, 'CD_EXAM_SETUP_PRV', 'WRITE') || managesTemplates(u);

/** The uploaded design: a JPEG of at most 2480 px on its long side (A4 at 300 dpi). */
export async function backgroundImage(f: FormDataEntryValue | null) {
  if (!f || typeof f === 'string' || f.size === 0) return null;
  if (f.size > 25_000_000) throw new Error('The design file is larger than 25 MB');
  if (!f.type.startsWith('image/')) throw new Error('Upload the marksheet design as an image (PNG or JPG). For a PDF, save or export the page as PNG / JPG first.');
  try {
    const { data, info } = await sharp(Buffer.from(await f.arrayBuffer()), { failOn: 'none' }).rotate()
      .resize(2480, 2480, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' })
      .jpeg({ quality: 86, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { mime: 'image/jpeg', data, width: info.width, height: info.height };
  } catch {
    throw new Error('The design image could not be read – please use a PNG or JPG file.');
  }
}

export async function templateFieldOptions(enterpriseId: string) {
  return (await activeFields(enterpriseId, 'STUDENT')).map((f) => ({ key: `af_${f.field_code}`, label: f.label, sample: f.label }));
}
export async function cleanLayout(enterpriseId: string, raw: string | null) {
  let parsed: unknown = [];
  try { parsed = JSON.parse(raw || '[]'); } catch { throw new Error('The layout could not be read – reload the page and try again'); }
  return sanitize(parsed, (await templateFieldOptions(enterpriseId)).map((f) => f.key));
}

export async function templatesFor(enterpriseId: string) {
  return sql`select id, name, default_flag, bg_width, bg_height, exists (select 1 from jsonb_array_elements(elements) e where e->>'kind' = 'signature') has_sig from marksheet_template where enterprise_id = ${enterpriseId} and active_flag = 'Y' and bg_data is not null order by default_flag desc, name`;
}

/** Candidates of the exam this user may print for (published results only unless `all`). */
export async function printableCandidates(u: SessionUser, exam: Row, all = false) {
  const today = todayISO();
  const admin = printsAll(u);
  const myGrades = (await sql`select grade_id from exam_examiner where exam_id = ${exam.id} and person_id = ${u.personId ?? 0}`).map((r) => String(r.grade_id));
  return sql`
    select c.id, c.person_id, c.result_code, c.published_flag, c.percentage, c.grade_rating, a.assignment_number,
      (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select name from class_f f where f.id = ex.class_id order by f.effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = ex.section_id order by f.effective_start_date desc limit 1) section_name,
      mi.serial_no, mi.print_count, mi.last_printed_at
    from exam_candidate c join assignment a on a.id = c.assignment_id
    left join assignment_f ex on ex.id = a.id and ${exam.exam_date}::date between ex.effective_start_date and ex.effective_end_date
    left join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    left join marksheet_issue mi on mi.candidate_id = c.id
    where c.exam_id = ${exam.id} ${all ? sql`` : sql`and c.published_flag = 'Y'`}
      ${admin ? sql`` : myGrades.length
        ? sql`and (c.current_grade_id in ${sql(myGrades)} or exists (select 1 where true ${studentScopeSql(u, today)}))`
        : studentScopeSql(u, today)}
    order by class_name nulls last, section_name nulls last, full_name`;
}

/** Give each candidate a marksheet number (kept for reprints) and count the print. */
export async function issueNumbers(u: SessionUser, exam: Row, template: Row, candidateIds: string[]) {
  return sql.begin(async (tx) => {
    const [t] = await tx`select * from marksheet_template where id = ${template.id} for update`;
    let next = Number(t.serial_next);
    const have = new Map((await tx`select candidate_id, serial_no from marksheet_issue where candidate_id in ${tx(candidateIds)}`).map((r) => [String(r.candidate_id), r.serial_no as string]));
    for (const cid of candidateIds) {
      if (have.has(cid)) {
        await tx`update marksheet_issue set print_count = print_count + 1, template_id = ${t.id}, last_printed_by = ${u.username}, last_printed_at = now() where candidate_id = ${cid}`;
        continue;
      }
      const serial = `${t.serial_prefix ?? ''}${String(next).padStart(Number(t.serial_pad) || 1, '0')}`;
      next++;
      await tx`insert into marksheet_issue (exam_id, candidate_id, template_id, serial_no, issued_by, last_printed_by) values (${exam.id}, ${cid}, ${t.id}, ${serial}, ${u.username}, ${u.username})`;
      have.set(cid, serial);
    }
    if (next !== Number(t.serial_next)) await tx`update marksheet_template set serial_next = ${next} where id = ${t.id}`;
    await tx`update exam set marksheet_template_id = ${t.id} where id = ${exam.id}`;
    return have;
  });
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const fmt = (v: number | null) => (v === null ? '' : String(Math.round(v * 100) / 100));

/** The values and subject rows of each candidate's marksheet. */
export async function marksheetData(exam: Row, candidateIds: string[], serials: Map<string, string>): Promise<Map<string, MarksheetData>> {
  const out = new Map<string, MarksheetData>();
  if (!candidateIds.length) return out;
  const cands = await sql`
    select c.*, a.assignment_number, p.person_number, p.date_of_birth,
      (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select gender_code from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) gender_code,
      (select attributes from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) attributes,
      (select name from class_f f where f.id = ex.class_id order by (${exam.exam_date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = ex.section_id order by (${exam.exam_date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1) section_name,
      (select name from business_unit_f f where f.id = ex.business_unit_id order by f.effective_start_date desc limit 1) bu_name,
      (select name from branch_f f where f.id = ex.branch_id order by f.effective_start_date desc limit 1) branch_name,
      (select name from student_grade_f g where g.id = coalesce(c.promoted_from_grade_id, c.current_grade_id) order by effective_start_date desc limit 1) grade_name,
      (select name from student_grade_f g where g.id = c.promoted_to_grade_id order by effective_start_date desc limit 1) target_name,
      exists (select 1 from person_photo ph where ph.person_id = c.person_id) has_photo
    from exam_candidate c join assignment a on a.id = c.assignment_id join person p on p.id = c.person_id
    left join exam_grade eg on eg.exam_id = c.exam_id and eg.grade_id = c.current_grade_id
    left join assignment_f ex on ex.id = a.id and ${exam.exam_date}::date between ex.effective_start_date and ex.effective_end_date
    where c.exam_id = ${exam.id} and c.id in ${sql(candidateIds)}`;
  const subs = await sql`select es.id, es.grade_id, es.optional_flag, es.max_marks, es.pass_marks, es.display_seq,
      (select name from subject_f f where f.id = es.subject_id order by f.effective_start_date desc limit 1) subject
    from exam_subject es where es.exam_id = ${exam.id} order by es.display_seq, es.id`;
  const chosen = new Set((await sql`select candidate_id || '_' || exam_subject_id k from exam_candidate_subject where candidate_id in ${sql(candidateIds)}`).map((r) => r.k as string));
  const marks = new Map((await sql`select candidate_id || '_' || exam_subject_id k, marks, absent_flag, pass_flag, grade_rating from exam_mark where candidate_id in ${sql(candidateIds)}`).map((r) => [r.k as string, r]));
  const contacts = await sql`select person_id, relationship_code, name from person_contact where person_id in ${sql(cands.map((c) => String(c.person_id)))} order by primary_flag desc, id`;
  const meanings = new Map((await sql`select lookup_type || '|' || lookup_code k, meaning from lookup_value where lookup_type in ('GENDER', 'EXAM_RESULT', 'EXAM_TYPE')`).map((r) => [r.k as string, r.meaning as string]));
  const [ay] = await sql`select name from academic_year where id = ${exam.academic_year_id}`;
  const bands = await gradingBands(exam.grading_scale_id);
  const sfields = await activeFields(exam.enterprise_id, 'STUDENT');
  const show = await fieldDisplay(sfields);
  const examDate = String(exam.exam_date).slice(0, 10);
  const d = new Date(examDate + 'T00:00:00');

  for (const c of cands) {
    const cid = String(c.id);
    const mine = subs.filter((s) => (!s.grade_id || String(s.grade_id) === String(c.current_grade_id)) && (s.optional_flag !== 'Y' || chosen.has(`${cid}_${s.id}`)));
    let tMax = 0, tPass = 0, tGot = 0;
    const rows = mine.map((s, i) => {
      const m = marks.get(`${cid}_${s.id}`);
      const max = n(s.max_marks), pass = n(s.pass_marks), got = m && m.absent_flag !== 'Y' ? n(m.marks) : null;
      tMax += max ?? 0; tPass += pass ?? 0; tGot += got ?? 0;
      const grade = m?.grade_rating ?? (got !== null && max ? ratingFor(bands, (got / max) * 100) : null);
      return {
        sno: String(i + 1), subject: s.subject ?? '', max: fmt(max), pass: fmt(pass),
        marks: m?.absent_flag === 'Y' ? 'AB' : got === null ? (m?.grade_rating ?? '') : fmt(got),
        grade: grade ?? '', pf: m?.pass_flag === 'Y' ? 'P' : m?.pass_flag === 'N' || m?.absent_flag === 'Y' ? 'F' : '',
      };
    });
    const con = (rel: string) => (contacts.find((k) => String(k.person_id) === String(c.person_id) && k.relationship_code === rel)?.name as string) ?? '';
    const values: Record<string, string> = {
      serial_no: serials.get(cid) ?? '', candidate_name: c.full_name ?? '', registration_no: c.assignment_number ?? '', person_number: c.person_number ?? '',
      level: c.grade_name ?? '', level_achieved: c.target_name ?? '', year_of_passing: String(d.getFullYear()),
      month_year: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }), exam_name: exam.name ?? '', exam_date: fmtDate(examDate),
      exam_type: meanings.get(`EXAM_TYPE|${exam.exam_type_code}`) ?? exam.exam_type_code ?? '', academic_year: ay?.name ?? '',
      class: c.class_name ?? '', section: c.section_name ?? '', branch: c.branch_name ?? '', business_unit: c.bu_name ?? '',
      father: con('FATHER'), mother: con('MOTHER'), date_of_birth: c.date_of_birth ? fmtDate(c.date_of_birth) : '', age: c.date_of_birth ? String(ageOn(c.date_of_birth, examDate) ?? '') : '',
      gender: meanings.get(`GENDER|${c.gender_code}`) ?? c.gender_code ?? '',
      total_max: fmt(tMax), total_pass: fmt(tPass), total_obtained: fmt(n(c.total_marks) ?? tGot),
      percentage: c.percentage === null ? '' : `${fmt(n(c.percentage))}%`, rating: c.grade_rating ?? '',
      result: meanings.get(`EXAM_RESULT|${c.result_code}`) ?? c.result_code ?? '', issue_date: fmtDate(todayISO()),
    };
    for (const f of sfields) values[`af_${f.field_code}`] = show(f, c.attributes?.[f.field_code]) || '';
    out.set(cid, { values, rows, photoUrl: c.has_photo ? `/api/photo/${c.person_id}` : null });
  }
  return out;
}

export const layoutOf = (t: Row) => (Array.isArray(t.elements) ? (t.elements as Element[]) : []);

/** Built-in fonts plus the ones the school uploaded. */
export async function fontOptions(enterpriseId: string): Promise<FontOpt[]> {
  const own = await sql`select id, name from marksheet_font where enterprise_id = ${enterpriseId} order by name`;
  return [...FONTS, ...own.map((f) => customFont({ id: String(f.id), name: f.name }))];
}

const FONT_TYPES: [RegExp, string, (b: Buffer) => boolean][] = [
  [/\.ttf$/i, 'font/ttf', (b) => b.readUInt32BE(0) === 0x00010000 || b.toString('latin1', 0, 4) === 'true'],
  [/\.otf$/i, 'font/otf', (b) => b.toString('latin1', 0, 4) === 'OTTO'],
  [/\.woff$/i, 'font/woff', (b) => b.toString('latin1', 0, 4) === 'wOFF'],
  [/\.woff2$/i, 'font/woff2', (b) => b.toString('latin1', 0, 4) === 'wOF2'],
];
/** An uploaded font file (TTF, OTF, WOFF or WOFF2, at most 5 MB). */
export async function fontFile(f: FormDataEntryValue | null) {
  if (!f || typeof f === 'string' || f.size === 0) return null;
  if (f.size > 5_000_000) throw new Error('The font file is larger than 5 MB');
  const t = FONT_TYPES.find(([re]) => re.test(f.name));
  if (!t) throw new Error('Upload a font file: .ttf, .otf, .woff or .woff2');
  const data = Buffer.from(await f.arrayBuffer());
  if (data.length < 12 || !t[2](data)) throw new Error('This file is not a valid font');
  return { mime: t[1], data, name: f.name.replace(/\.[^.]+$/, '') };
}

/**
 * A signature for marksheets, drawn on screen or a photo of one on white paper: the paper is made
 * transparent (so the marksheet design shows through), the empty margin trimmed, at most 900 px wide.
 */
export async function signatureImage(file: FormDataEntryValue | null, drawn: string | null) {
  let buf: Buffer | null = null;
  if (file && typeof file !== 'string' && file.size > 0) {
    if (file.size > 25_000_000) throw new Error('The picture is larger than 25 MB');
    if (!file.type.startsWith('image/')) throw new Error('Upload the signature as a PNG or JPG picture');
    buf = Buffer.from(await file.arrayBuffer());
  } else if (drawn?.startsWith('data:image/png;base64,')) buf = Buffer.from(drawn.slice(22), 'base64');
  if (!buf) return null;
  try {
    const { data, info } = await sharp(buf, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' })
      .resize(1800, 600, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const a = lum >= 225 ? 0 : lum <= 140 ? 255 : Math.round(((225 - lum) / 85) * 255);
      data[i + 3] = a; if (a > 128) ink++;
    }
    if (ink < 30) throw new Error('empty');
    const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    const out = await sharp(png).trim({ threshold: 1 }).resize(900, 300, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
    return { mime: 'image/png', data: out };
  } catch (e) {
    if (e instanceof Error && e.message === 'empty') throw new Error('No signature found – draw it in the box or upload a clearer picture');
    throw new Error('The signature picture could not be read – please use a PNG or JPG.');
  }
}

export async function signaturesFor(enterpriseId: string) {
  return sql`select id, name, title, extract(epoch from last_update_date)::bigint v from marksheet_signature where enterprise_id = ${enterpriseId} order by name`;
}

/** The template for viewing a marksheet in the portal: the one last used for the exam, else the default. */
export async function portalTemplate(exam: Row) {
  const [t] = await sql`select id, name, bg_width, bg_height, elements, font, extract(epoch from last_update_date)::bigint v from marksheet_template
    where enterprise_id = ${exam.enterprise_id} and active_flag = 'Y' and bg_data is not null
    order by (id = ${exam.marksheet_template_id ?? 0}) desc, default_flag desc, name limit 1`;
  return t ?? null;
}

/** A marksheet number for one candidate (given once; viewing in the portal does not count as a print). */
export async function ensureSerial(exam: Row, templateId: string | number, candidateId: string, by: string) {
  return sql.begin(async (tx) => {
    const [have] = await tx`select serial_no from marksheet_issue where candidate_id = ${candidateId}`;
    if (have) return have.serial_no as string;
    const [t] = await tx`select * from marksheet_template where id = ${templateId} for update`;
    const serial = `${t.serial_prefix ?? ''}${String(t.serial_next).padStart(Number(t.serial_pad) || 1, '0')}`;
    await tx`insert into marksheet_issue (exam_id, candidate_id, template_id, serial_no, print_count, issued_by, last_printed_by) values (${exam.id}, ${candidateId}, ${t.id}, ${serial}, 0, ${by}, ${by})`;
    await tx`update marksheet_template set serial_next = serial_next + 1 where id = ${t.id}`;
    return serial;
  });
}
