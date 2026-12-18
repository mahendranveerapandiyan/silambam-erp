'use server';
import { sql } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { assertManageExam } from '@/lib/examAccess';
import { examPublished } from '@/lib/notifications';
import { readHistory, runHistory, type HOutcome, type HRow } from '@/lib/examHistory';

async function examOf(id: string) {
  const u = await requireUser();
  const [exam] = await sql`select * from exam where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!exam) throw new Error('Exam not found');
  await assertManageExam(u, exam);
  if (exam.status_code === 'DRAFT') throw new Error('Finish the exam setup first (grades and subjects), then load the results');
  return { u, exam };
}

/** Upload old results: every row is checked, nothing is saved. */
export async function uploadExamHistory(examId: string, fd: FormData) {
  await act(backOf(fd, `/exams/${examId}?tab=load`), async () => {
    const { u, exam } = await examOf(examId);
    const f = fd.get('file');
    if (!(f instanceof File) || !f.size) throw new Error('Choose the filled-in Excel file');
    if (f.size > 8_000_000) throw new Error('The file is larger than 8 MB');
    const rows = await readHistory(exam, Buffer.from(await f.arrayBuffer()));
    const checked = await runHistory(u, exam, rows, true);
    const stored = rows.map((r) => ({ ...r, check: checked.find((c) => c.row === r.row) }));
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: 'STUDENT', job_type: 'EXAM', entity_key: `exam:${examId}`, title: f.name || 'Results', rows: stored as any, created_by: u.username, created_by_user_id: u.id })} returning id`;
    const ok = checked.filter((c) => c.ok).length;
    return { to: `/exams/${examId}?tab=load&job=${j.id}`, msg: `${rows.length} row(s) checked: ${ok} ready${ok < rows.length ? `, ${rows.length - ok} with problems` : ''}. Nothing is saved until you import.` };
  });
}

/** Import the rows that passed; optionally publish them so they show on the student pages. */
export async function importExamHistory(examId: string, jobId: string, fd: FormData) {
  await act(backOf(fd, `/exams/${examId}?tab=load&job=${jobId}`), async () => {
    const { u, exam } = await examOf(examId);
    const o = formObj(fd);
    const [j] = await sql`update bulk_job set status_code = 'DONE', finished_at = now() where id = ${jobId} and enterprise_id = ${u.enterpriseId} and job_type = 'EXAM'
      and entity_key = ${`exam:${examId}`} and status_code = 'CHECKED' returning rows`;
    if (!j) throw new Error('This upload has already been imported (or was not found)');
    const rows = (j.rows as (HRow & { check?: HOutcome })[]).filter((r) => r.check?.ok);
    const results = await runHistory(u, exam, rows, false);
    await sql`update bulk_job set results = ${results as any} where id = ${jobId}`;
    const ids = results.filter((r) => r.ok && r.candidateId).map((r) => r.candidateId!);
    let published = 0;
    if (o.publish === 'Y' && ids.length) {
      published = (await sql`update exam_candidate set published_flag = 'Y' where id in ${sql(ids)} and published_flag = 'N' returning id`).length;
      const [left] = await sql`select count(*)::int n from exam_candidate where exam_id = ${examId} and published_flag = 'N'`;
      if (!left.n) await sql`update exam set status_code = 'PUBLISHED', last_updated_by = ${u.username}, last_update_date = now() where id = ${examId}`;
      if (o.notify === 'Y') await examPublished(u, exam as { id: string; name: string }, ids);
    }
    const done = results.filter((r) => r.ok).length;
    return { to: `/exams/${examId}?tab=load&job=${jobId}`, msg: `${done} result(s) saved${results.length - done ? `, ${results.length - done} failed` : ''}${published ? ` · ${published} published – they now show on the student pages` : ' · not published yet (publish them to show on the student pages)'}. No student was promoted.` };
  });
}
