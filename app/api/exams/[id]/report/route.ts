import { getUser, canAny } from '@/lib/auth';
import { sql } from '@/lib/db';
import { examReport, reportWorkbook } from '@/lib/examReport';

/** Exam › Report as Excel (same rows and columns as the page). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !canAny(u, ['CD_EXAM_SETUP_PRV', 'CD_EXAM_CANDIDATE_PRV', 'CD_EXAM_EXAMINER'])) return new Response('Forbidden', { status: 403 });
  const [exam] = await sql`select * from exam where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!exam) return new Response('Not found', { status: 404 });
  const data = await examReport(u, exam, (exam.report_fields ?? []) as string[]);
  const buf = await reportWorkbook(exam, data);
  return new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="exam-report-${id}.xlsx"` } });
}
