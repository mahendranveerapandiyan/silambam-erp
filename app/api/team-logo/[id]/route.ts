import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** A competition team's logo. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [t] = await sql`select logo_mime, logo_data from cmp_team where id = ${id} and enterprise_id = ${u.enterpriseId} and logo_data is not null`;
  if (!t) return new Response('Not found', { status: 404 });
  return new Response(t.logo_data, { headers: { 'Content-Type': t.logo_mime, 'Cache-Control': 'private, max-age=300' } });
}
