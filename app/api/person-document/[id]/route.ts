import { sql } from '@/lib/db';
import { getUser, canAny } from '@/lib/auth';
import { assertStudentAccess } from '@/lib/scope';
import { todayISO } from '@/lib/util';

/** A person's documents (TC, experience / offer letters, certificates). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  const { id } = await params;
  const [d] = await sql`select d.mime, d.data, d.file_name, d.person_id, p.enterprise_id,
      exists (select 1 from assignment a where a.person_id = d.person_id and a.assignment_type = 'STAFF') staff
    from person_document d join person p on p.id = d.person_id where d.id = ${id}`;
  if (!d || String(d.enterprise_id) !== String(u.enterpriseId)) return new Response('Not found', { status: 404 });
  const ok = (d.staff && canAny(u, ['CD_STAFF_DIRECTORY_PRV'])) || (canAny(u, ['CD_STUDENT_DIRECTORY_PRV']) && (await assertStudentAccess(u, d.person_id, todayISO()).then(() => true, () => false)));
  if (!ok && String(u.personId) !== String(d.person_id)) return new Response('Forbidden', { status: 403 });
  return new Response(d.data, { headers: { 'Content-Type': d.mime, 'Content-Disposition': `inline; filename="${String(d.file_name ?? 'document').replace(/[^\w.\-]/g, '_')}"`, 'Cache-Control': 'private, max-age=300' } });
}
