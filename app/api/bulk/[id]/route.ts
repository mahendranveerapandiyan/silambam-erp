import { getUser, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { reportWorkbook, type Checked, type Result } from '@/lib/bulkPeople';

/** The check report or the results (numbers, logins, temporary passwords) of a bulk upload / mass action. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u) return new Response('Forbidden', { status: 403 });
  const [j] = await sql`select * from bulk_job where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!j || !can(u, j.person_kind === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV', 'WRITE')) return new Response('Not found', { status: 404 });
  const data = await reportWorkbook(j.person_kind, j.rows as Checked[], (j.results as Result[] | null) ?? null);
  const name = `${j.job_type === 'MASS' ? 'mass-action' : 'upload'}-${j.results ? 'results' : 'check'}-${id}.xlsx`;
  return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` } });
}
