import 'server-only';
import ExcelJS from 'exceljs';
import { sql, type Row } from './db';
import type { SessionUser } from './auth';
import { examGrades, examSubjects, subjectScore, ratingFor, gradingBands, recomputeCandidate, type ExamSubject } from './examSetup';
import { todayISO } from './util';

/*
 * Old grade exam results loaded from Excel: the exam is defined as usual (grades, subjects, pass marks), then
 * one row per student – the grade they appeared for and the marks of each subject (or AB for absent).
 * Overall Result / Percentage / Rating may be given for old records that have no subject marks (they override).
 * Rows are checked first (nothing saved), then imported; publishing them makes them show on the student pages.
 * No promotion is done – the students' current grades are not changed.
 */

type Col = { key: string; header: string; es?: ExamSubject; partIndex?: number; grade?: string | null; note: string };

const norm = (s: unknown) => String(s ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

export async function historyColumns(exam: Row) {
  const grades = await examGrades(String(exam.id), todayISO());
  const gName = new Map(grades.map((g) => [String(g.grade_id), g.name as string]));
  const subjects = await examSubjects(String(exam.id));
  const cols: Col[] = [
    { key: 'number', header: 'Student No. *', note: 'the student number' },
    { key: 'name', header: 'Student Name', note: 'for reference only – not changed' },
    { key: 'grade', header: 'Grade Appeared *', note: `the grade the student sat the exam for: ${grades.map((g) => g.name).join(', ')}` },
  ];
  for (const es of subjects) {
    const g = es.grade_id ? gName.get(String(es.grade_id)) ?? 'grade' : null;
    es.parts.forEach((p, i) => {
      const base = es.combined_flag === 'Y' ? `${es.subject_name} – ${p.name}` : es.subject_name;
      cols.push({ key: `m_${es.id}_${p.id}`, header: `${base}${g ? ` [${g}]` : ''} (/${p.max})`, es, partIndex: i, grade: es.grade_id ? String(es.grade_id) : null,
        note: `marks out of ${p.max} (pass ${p.pass}) or AB for absent${es.optional_flag === 'Y' ? ' – optional subject: fill only if taken' : ''}${g ? ` – only for ${g}` : ''}` });
    });
  }
  cols.push({ key: 'result', header: 'Result', note: 'optional – Pass / Fail / Absent; overrides the result worked out from the marks (for old records without marks)' });
  cols.push({ key: 'percentage', header: 'Percentage', note: 'optional – overrides the percentage worked out from the marks' });
  cols.push({ key: 'rating', header: 'Grade / Rating', note: 'optional – e.g. A+; empty = from the grading range' });
  return { cols, grades, subjects };
}

export async function historyTemplate(exam: Row, withStudents: boolean) {
  const { cols, grades } = await historyColumns(exam);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', ySplit: 1, xSplit: 3 }] });
  const lists = wb.addWorksheet('Lists');
  const readme = wb.addWorksheet('Read me');
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, Math.min(40, c.header.length + 2)) }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i <= 3 ? 'FF0369A1' : cols[i - 1].es ? 'FF15803D' : 'FF475569' } }; });
  ws.getColumn(1).numFmt = '@';
  lists.getCell('A1').value = 'Grades'; grades.forEach((g, i) => { lists.getCell(`A${i + 2}`).value = g.name; });
  lists.getCell('B1').value = 'Result'; ['Pass', 'Fail', 'Absent'].forEach((v, i) => { lists.getCell(`B${i + 2}`).value = v; });
  const gi = cols.findIndex((c) => c.key === 'grade') + 1, ri = cols.findIndex((c) => c.key === 'result') + 1;
  for (let r = 2; r <= 1001; r++) {
    ws.getCell(r, gi).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$A$2:$A$${grades.length + 1}`], showErrorMessage: false };
    ws.getCell(r, ri).dataValidation = { type: 'list', allowBlank: true, formulae: ['Lists!$B$2:$B$4'], showErrorMessage: false };
  }
  if (withStudents) {
    // students now in (or who were in) the exam's grades, as a starting list
    const ids = grades.map((g) => String(g.grade_id));
    const rows = ids.length ? await sql`select a.assignment_number, trim(concat_ws(' ', pf.first_name, pf.last_name)) name,
        (select name from student_grade_f g where g.id = af.student_grade_id order by effective_start_date desc limit 1) grade
      from assignment a join assignment_f af on af.id = a.id and current_date between af.effective_start_date and af.effective_end_date
      left join lateral (select * from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) pf on true
      where a.enterprise_id = ${exam.enterprise_id} and a.assignment_type = 'STUDENT' and af.student_grade_id in ${sql(ids)} order by name` : [];
    for (const r of rows) ws.addRow({ number: r.assignment_number, name: r.name, grade: r.grade });
  }
  readme.columns = [{ header: 'Column', key: 'h', width: 40 }, { header: 'What to enter', key: 'n', width: 100 }];
  readme.getRow(1).font = { bold: true };
  for (const line of [
    'One row per student. Fill the grade they appeared for and the marks of each subject of that grade (AB = absent).',
    'Subjects marked [grade] belong to that grade only – leave them empty for other grades.',
    'For old records without subject marks, fill only Result (and Percentage / Grade if known).',
    'Upload: every row is checked first (nothing is saved), then import. Publish to show the results on the student pages. No student is promoted.',
  ]) readme.addRow({ h: 'How it works', n: line });
  readme.addRow({});
  for (const c of cols) readme.addRow({ h: c.header, n: c.note });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type HRow = { row: number; values: Record<string, string> };
export type HOutcome = { row: number; name: string; number: string; ok: boolean; message: string; candidateId?: string };

const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') { const o = v as any; if ('result' in o) return text(o.result); if ('text' in o) return String(o.text); if ('richText' in o) return o.richText.map((x: any) => x.text).join(''); }
  return String(v).trim();
};

export async function readHistory(exam: Row, data: Buffer): Promise<HRow[]> {
  const { cols } = await historyColumns(exam);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('The file could not be read – upload the Excel (.xlsx) template of this exam.'); }
  const ws = wb.worksheets.find((w) => !['lists', 'read me'].includes(w.name.toLowerCase()));
  if (!ws) throw new Error('The workbook has no sheet with data.');
  const byHeader = new Map(cols.map((c) => [norm(c.header), c.key]));
  const head: (string | null)[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { head[i] = byHeader.get(norm(text(cell.value))) ?? null; });
  if (!head.includes('number') || !head.includes('grade')) throw new Error('The first row must hold the column names of this exam’s template (Student No., Grade Appeared, subjects …). Download the template.');
  const rows: HRow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values: Record<string, string> = {};
    r.eachCell({ includeEmpty: false }, (cell, i) => { const k = head[i]; if (k) values[k] = text(cell.value); });
    // a row with only the number / name / grade (the student list of the template) is not a result
    if (Object.entries(values).some(([k, v]) => v && !['number', 'name', 'grade'].includes(k))) rows.push({ row: n, values });
  });
  if (!rows.length) throw new Error('No results in the sheet – fill the marks (or Result) of at least one student.');
  if (rows.length > 2000) throw new Error('At most 2,000 rows at a time.');
  return rows;
}

class DryRun extends Error {}

/** Check (dryRun) or save the rows; candidates and marks are created / updated for the exam. */
export async function runHistory(u: SessionUser, exam: Row, rows: HRow[], dryRun: boolean): Promise<HOutcome[]> {
  const { grades, subjects } = await historyColumns(exam);
  const bands = await gradingBands(exam.grading_scale_id);
  const out: HOutcome[] = [];
  const seen = new Map<string, number>();
  try {
    await sql.begin(async (tx0) => {
      for (const r of rows) {
        const v = r.values;
        const o: HOutcome = { row: r.row, name: v.name ?? '', number: v.number ?? '', ok: false, message: '' };
        try {
          await (tx0 as any).savepoint(async (tx: typeof sql) => {
            const number = (v.number ?? '').trim();
            if (!number) throw new Error('Student No. is required');
            if (seen.has(number.toUpperCase())) throw new Error(`The same student is on row ${seen.get(number.toUpperCase())}`);
            seen.set(number.toUpperCase(), r.row);
            const [a] = await tx`select a.id, a.person_id, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) name
              from assignment a where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STUDENT' and upper(a.assignment_number) = upper(${number})`;
            if (!a) throw new Error(`No student with the number ${number}`);
            o.name = a.name;
            const g = grades.find((x) => norm(x.name) === norm(v.grade));
            if (!g) throw new Error(v.grade ? `Grade "${v.grade}" is not a grade of this exam (${grades.map((x) => x.name).join(', ')})` : 'Grade Appeared is required');
            const gradeId = String(g.grade_id);
            // the candidate
            const [cur] = await tx`select * from exam_candidate where exam_id = ${exam.id} and person_id = ${a.person_id}`;
            if (cur?.published_flag === 'Y') throw new Error('This student’s result is already published – roll it back on the exam first to change it');
            let cid: string;
            if (cur) {
              cid = String(cur.id);
              await tx`update exam_candidate set current_grade_id = ${gradeId}, assignment_id = ${a.id} where id = ${cid}`;
            } else {
              cid = String((await tx`insert into exam_candidate ${tx({ exam_id: exam.id, person_id: a.person_id, assignment_id: a.id, academic_year_id: exam.academic_year_id, exam_type_code: exam.exam_type_code,
                current_grade_id: gradeId, result_code: 'PENDING', promoted_flag: 'N', published_flag: 'N', assigned_by: `${u.username} (loaded from Excel)` })} returning id`)[0].id);
            }
            // marks of the subjects of that grade
            let entered = 0;
            for (const es of subjects.filter((s) => !s.grade_id || String(s.grade_id) === gradeId)) {
              const cells = es.parts.map((p) => (v[`m_${es.id}_${p.id}`] ?? '').trim());
              if (cells.every((c) => !c)) continue;
              const absent = cells.some((c) => /^(ab|absent|a)$/i.test(c));
              const partMarks: (number | null)[] = es.parts.map((p, i) => {
                if (absent) return null;
                const c = cells[i];
                if (!c) throw new Error(`${es.subject_name}${es.combined_flag === 'Y' ? ` – ${p.name}` : ''}: marks missing`);
                const n = Number(c);
                if (Number.isNaN(n) || n < 0 || n > p.max) throw new Error(`${es.subject_name}${es.combined_flag === 'Y' ? ` – ${p.name}` : ''}: "${c}" must be between 0 and ${p.max} (or AB)`);
                return n;
              });
              if (es.optional_flag === 'Y') await tx`insert into exam_candidate_subject (candidate_id, exam_subject_id) values (${cid}, ${es.id}) on conflict do nothing`;
              for (const [i, p] of es.parts.entries())
                await tx`insert into exam_unit_mark (candidate_id, exam_subject_id, component_id, marks, absent_flag, entered_by) values (${cid}, ${es.id}, ${p.id}, ${partMarks[i]}, ${absent ? 'Y' : 'N'}, ${u.username})
                  on conflict (candidate_id, exam_subject_id, component_id) do update set marks = excluded.marks, absent_flag = excluded.absent_flag, entered_by = excluded.entered_by, entered_at = now()`;
              const sc = absent ? { marks: null, pass: false } : subjectScore(es, partMarks);
              await tx`insert into exam_mark (candidate_id, exam_subject_id, marks, absent_flag, pass_flag, grade_rating, entered_by)
                values (${cid}, ${es.id}, ${sc.marks}, ${absent ? 'Y' : 'N'}, ${sc.marks === null ? null : sc.pass ? 'Y' : 'N'}, ${sc.marks === null ? null : ratingFor(bands, (sc.marks / Number(es.max_marks)) * 100)}, ${u.username})
                on conflict (candidate_id, exam_subject_id) do update set marks = excluded.marks, absent_flag = excluded.absent_flag, pass_flag = excluded.pass_flag, grade_rating = excluded.grade_rating, entered_by = excluded.entered_by, entered_at = now()`;
              entered++;
            }
            await recomputeCandidate(tx, exam, cid);
            // overrides for old records
            const res = (v.result ?? '').trim().toUpperCase();
            const resCode = !res ? null : res.startsWith('P') ? 'PASS' : res.startsWith('F') ? 'FAIL' : res.startsWith('A') ? 'ABSENT' : 'BAD';
            if (resCode === 'BAD') throw new Error(`Result "${v.result}" – use Pass, Fail or Absent`);
            const pct = (v.percentage ?? '').replace('%', '').trim();
            if (pct && (Number.isNaN(Number(pct)) || Number(pct) < 0 || Number(pct) > 100)) throw new Error(`Percentage "${v.percentage}" must be between 0 and 100`);
            if (!entered && !resCode) throw new Error('Enter the subject marks or the Result');
            if (resCode || pct || v.rating) {
              await tx`update exam_candidate set result_code = coalesce(${resCode}, result_code), percentage = coalesce(${pct ? Number(pct) : null}::numeric, percentage),
                grade_rating = coalesce(${v.rating || (pct ? ratingFor(bands, Number(pct)) : null)}, grade_rating) where id = ${cid}`;
            }
            // a percentage without subject marks: the obtained marks follow from the grade's maximum
            if (pct && !entered) {
              const max = subjects.filter((x) => (!x.grade_id || String(x.grade_id) === gradeId) && x.optional_flag !== 'Y').reduce((t, x) => t + Number(x.max_marks), 0);
              if (max) await tx`update exam_candidate set total_marks = ${Math.round(Number(pct) * max) / 100} where id = ${cid}`;
            }
            const [c] = await tx`select result_code, percentage from exam_candidate where id = ${cid}`;
            if (c.result_code === 'PENDING') throw new Error('Some subjects of the grade have no marks – fill them, or give the Result');
            o.candidateId = cid;
            o.message = `${g.name}: ${entered} subject(s) · ${c.result_code}${c.percentage !== null ? ` ${Number(c.percentage)}%` : ''}${cur ? ' (updated)' : ''}`;
          });
          o.ok = true;
        } catch (e) { o.message = (e as Error).message; }
        out.push(o);
      }
      if (dryRun) throw new DryRun();
    });
  } catch (e) { if (!(e instanceof DryRun)) throw e; }
  return out;
}
