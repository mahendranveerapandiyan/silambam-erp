import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** A marksheet signature image (transparent PNG). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [s] = await sql`select mime, data from marksheet_signature where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!s) return new Response('Not found', { status: 404 });
  return new Response(s.data, { headers: { 'Content-Type': s.mime, 'Cache-Control': 'private, max-age=60' } });
}
