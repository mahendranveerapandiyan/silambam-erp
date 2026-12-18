import { getUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { canManageExam } from '@/lib/examAccess';
import { historyTemplate } from '@/lib/examHistory';

/** Excel template for loading old results of an exam (optionally with the students of its grades). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [exam] = await sql`select * from exam where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!exam || !(await canManageExam(u, exam))) return new Response('Forbidden', { status: 403 });
  const data = await historyTemplate(exam, new URL(req.url).searchParams.get('students') === '1');
  return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="results-${exam.code ?? id}.xlsx"` } });
}
