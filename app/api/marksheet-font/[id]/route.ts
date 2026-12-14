import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** A font the school uploaded for its marksheets. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [f] = await sql`select mime, data from marksheet_font where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(f.data, { headers: { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400' } });
}
