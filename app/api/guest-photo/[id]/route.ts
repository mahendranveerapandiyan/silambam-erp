import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** A guest participant's photo (staff only). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || u.roles.every((r) => r === 'PARENT' || r === 'STUDENT') || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [g] = await sql`select photo_mime, photo_data from cmp_guest where id = ${id} and enterprise_id = ${u.enterpriseId} and photo_data is not null`;
  if (!g) return new Response('Not found', { status: 404 });
  return new Response(g.photo_data, { headers: { 'Content-Type': g.photo_mime, 'Cache-Control': 'private, max-age=300' } });
}
