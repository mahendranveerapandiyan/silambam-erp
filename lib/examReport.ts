import 'server-only';
import ExcelJS from 'exceljs';
import { sql, type Row } from './db';
import { can, type SessionUser } from './auth';
import { studentScopeSql } from './scope';
import { activeFields, fieldDisplay } from './fields';
import { fmtDate, todayISO, ageOn } from './util';

/*
 * Exam › Report: one row per candidate – Student No., Name, Class, Section, Class Incharge 1 and 2,
 * the marks of each subject, total, %, rating and result – plus any extra fields chosen for the exam.
 * Incharges see their students (examiners also the grades they examine), administrators everyone.
 */

export type ReportField = { key: string; label: string };
export const EXTRA_FIELDS: ReportField[] = [
  { key: 'person_number', label: 'Person No.' }, { key: 'date_of_birth', label: 'Date of Birth' }, { key: 'age', label: 'Age' }, { key: 'gender', label: 'Gender' },
  { key: 'grade', label: 'Grade (at exam)' }, { key: 'business_unit', label: 'Business Unit' }, { key: 'branch', label: 'Branch' }, { key: 'phone', label: 'Mobile' },
  { key: 'father', label: 'Father' }, { key: 'mother', label: 'Mother' }, { key: 'primary_contact', label: 'Primary Contact & Phone' },
  { key: 'attendance', label: 'Attendance % (year to exam)' }, { key: 'fee_status', label: 'Exam Fee' }, { key: 'assigned_by', label: 'Assigned By' }, { key: 'published', label: 'Result Published' },
];

/** Extra fields offered for an exam: the list above plus the student additional fields. */
export async function availableFields(enterpriseId: string) {
  return [...EXTRA_FIELDS, ...(await activeFields(enterpriseId, 'STUDENT')).map((f) => ({ key: `af_${f.field_code}`, label: f.label }))];
}

export async function examReport(u: SessionUser, exam: Row, fields: string[]) {
  const id = String(exam.id);
  const today = todayISO();
  const admin = can(u, 'CD_EXAM_SETUP_PRV', 'WRITE');
  const myGrades = (await sql`select grade_id from exam_examiner where exam_id = ${id} and person_id = ${u.personId ?? 0}`).map((r) => String(r.grade_id));
  const cands = await sql`
    select c.id, c.person_id, c.result_code, c.total_marks, c.percentage, c.grade_rating, c.published_flag, c.assigned_by, c.current_grade_id,
      a.assignment_number, p.person_number, p.date_of_birth,
      (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select gender_code from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) gender_code,
      (select phone from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) phone,
      (select attributes from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) attributes,
      ex.class_id, ex.section_id, ex.business_unit_id, ex.branch_id,
      (select name from class_f f where f.id = ex.class_id order by (${exam.exam_date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = ex.section_id order by (${exam.exam_date}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc limit 1) section_name,
      (select name from business_unit_f f where f.id = ex.business_unit_id order by f.effective_start_date desc limit 1) bu_name,
      (select name from branch_f f where f.id = ex.branch_id order by f.effective_start_date desc limit 1) branch_name,
      (select name from student_grade_f g where g.id = c.current_grade_id order by effective_start_date desc limit 1) grade_name,
      d.payment_status fee_status, d.amount fee_amount
    from exam_candidate c join assignment a on a.id = c.assignment_id join person p on p.id = c.person_id
    left join assignment_f ex on ex.id = a.id and ${exam.exam_date}::date between ex.effective_start_date and ex.effective_end_date
    left join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    left join fee_demand_v d on d.id = c.fee_demand_id
    where c.exam_id = ${id} ${admin ? sql`` : myGrades.length
      ? sql`and (c.current_grade_id in ${sql(myGrades)} or exists (select 1 where true ${studentScopeSql(u, today)}))`
      : studentScopeSql(u, today)}
    order by class_name nulls last, section_name nulls last, full_name`;
  const ids = cands.map((c) => String(c.id));
  // subjects (one column per subject, across grades) and marks
  const subjects = await sql`select es.subject_id, min(es.display_seq) seq,
      (select name from subject_f f where f.id = es.subject_id order by f.effective_start_date desc limit 1) name, max(es.max_marks) max_marks
    from exam_subject es where es.exam_id = ${id} group by es.subject_id order by seq, name`;
  const marks = ids.length ? await sql`select m.candidate_id, es.subject_id, m.marks, m.absent_flag, m.grade_rating from exam_mark m join exam_subject es on es.id = m.exam_subject_id where m.candidate_id in ${sql(ids)}` : [];
  const mk = new Map(marks.map((m) => [`${m.candidate_id}_${m.subject_id}`, m]));
  // class incharges of the student's class / section on the exam date (primary first)
  const inch = await sql`select ci.class_id, ci.section_id, ci.primary_flag, (select trim(concat_ws(' ', first_name, last_name)) from person_f f where f.id = ci.person_id order by effective_start_date desc limit 1) name
    from class_incharge ci where ${exam.exam_date}::date between ci.start_date and ci.end_date order by ci.primary_flag desc, ci.start_date, ci.id`;
  const inchargesOf = (classId: unknown, sectionId: unknown) => [...new Set(inch.filter((r) => String(r.class_id) === String(classId) && (!r.section_id || String(r.section_id) === String(sectionId))).map((r) => r.name as string))];
  const contacts = fields.some((f) => ['father', 'mother', 'primary_contact'].includes(f)) && cands.length
    ? await sql`select person_id, relationship_code, name, phone, primary_flag from person_contact where person_id in ${sql(cands.map((c) => String(c.person_id)))} order by primary_flag desc, id` : [];
  const att = fields.includes('attendance') && cands.length ? await sql`select sa.person_id, count(*) filter (where lv.tag = 'PRESENT')::float p, count(*) filter (where lv.tag = 'HALF')::float h, count(*) filter (where lv.tag is distinct from 'EXCLUDE')::int n
      from student_attendance sa join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = sa.status_code
      where sa.person_id in ${sql(cands.map((c) => String(c.person_id)))} and sa.attendance_date between (select start_date from academic_year where id = ${exam.academic_year_id}) and ${exam.exam_date}
      group by sa.person_id` : [];
  const meanings = new Map((await sql`select lookup_type || '|' || lookup_code k, meaning from lookup_value where lookup_type in ('GENDER', 'EXAM_RESULT', 'FEE_PAYMENT_STATUS')`).map((r) => [r.k as string, r.meaning as string]));
  const extras = await availableFields(exam.enterprise_id);
  const sfields = await activeFields(exam.enterprise_id, 'STUDENT');
  const show = await fieldDisplay(sfields);

  const columns: ReportField[] = [
    { key: 'number', label: 'Student No.' }, { key: 'name', label: 'Student Name' }, { key: 'class', label: 'Class' }, { key: 'section', label: 'Section' },
    { key: 'inch1', label: 'Class Incharge 1' }, { key: 'inch2', label: 'Class Incharge 2' },
    ...fields.map((f) => extras.find((x) => x.key === f)).filter((x): x is ReportField => !!x),
    ...subjects.map((s) => ({ key: `sub_${s.subject_id}`, label: `${s.name}${s.max_marks ? ` (/${Number(s.max_marks)})` : ''}` })),
    { key: 'total', label: 'Total' }, { key: 'pct', label: '%' }, ...(exam.grading_scale_id ? [{ key: 'rating', label: 'Rating' }] : []), { key: 'result', label: 'Result' },
  ];
  const rows = cands.map((c) => {
    const inc = inchargesOf(c.class_id, c.section_id);
    const r: Record<string, string | number | null> = {
      number: c.assignment_number, name: c.full_name, class: c.class_name, section: c.section_name, inch1: inc[0] ?? null, inch2: inc[1] ?? null,
      total: c.total_marks === null ? null : Number(c.total_marks), pct: c.percentage === null ? null : Number(c.percentage), rating: c.grade_rating, result: meanings.get(`EXAM_RESULT|${c.result_code}`) ?? c.result_code,
    };
    for (const s of subjects) { const m = mk.get(`${c.id}_${s.subject_id}`); r[`sub_${s.subject_id}`] = m ? (m.absent_flag === 'Y' ? 'AB' : m.marks === null ? (m.grade_rating ?? null) : Number(m.marks)) : null; }
    const con = (rel: string) => { const x = contacts.find((k) => String(k.person_id) === String(c.person_id) && k.relationship_code === rel); return x ? `${x.name}${x.phone ? ` · ${x.phone}` : ''}` : null; };
    for (const f of fields) {
      switch (f) {
        case 'person_number': r[f] = c.person_number; break;
        case 'date_of_birth': r[f] = c.date_of_birth ? fmtDate(c.date_of_birth) : null; break;
        case 'age': r[f] = c.date_of_birth ? ageOn(c.date_of_birth, exam.exam_date) : null; break;
        case 'gender': r[f] = meanings.get(`GENDER|${c.gender_code}`) ?? c.gender_code; break;
        case 'grade': r[f] = c.grade_name; break;
        case 'business_unit': r[f] = c.bu_name; break;
        case 'branch': r[f] = c.branch_name; break;
        case 'phone': r[f] = c.phone; break;
        case 'father': r[f] = con('FATHER'); break;
        case 'mother': r[f] = con('MOTHER'); break;
        case 'primary_contact': { const x = contacts.find((k) => String(k.person_id) === String(c.person_id)); r[f] = x ? `${x.name}${x.phone ? ` · ${x.phone}` : ''}` : null; break; }
        case 'attendance': { const a = att.find((k) => String(k.person_id) === String(c.person_id)); r[f] = a && a.n ? Math.round(((a.p + a.h / 2) / a.n) * 1000) / 10 : null; break; }
        case 'fee_status': r[f] = c.fee_amount ? `${Number(c.fee_amount)} · ${meanings.get(`FEE_PAYMENT_STATUS|${c.fee_status}`) ?? c.fee_status}` : null; break;
        case 'assigned_by': r[f] = c.assigned_by; break;
        case 'published': r[f] = c.published_flag === 'Y' ? 'Yes' : 'No'; break;
        default: if (f.startsWith('af_')) { const sf = sfields.find((x) => `af_${x.field_code}` === f); r[f] = sf ? show(sf, c.attributes?.[sf.field_code]) || null : null; }
      }
    }
    return r;
  });
  return { columns, rows };
}

export async function reportWorkbook(exam: Row, data: Awaited<ReturnType<typeof examReport>>) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 2, xSplit: 2 }] });
  ws.columns = data.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(10, Math.min(30, c.label.length + 4)) }));
  for (const r of data.rows) ws.addRow(r);
  ws.getRow(1).font = { bold: true };
  ws.insertRow(1, [`${exam.name} – ${fmtDate(exam.exam_date)}`]); ws.getRow(1).font = { bold: true, size: 13 };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
