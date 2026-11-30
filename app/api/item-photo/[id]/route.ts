import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** Photos taken at hand-over / surrender of an item request (any signed-in user of the enterprise). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  const { id } = await params;
  const [p] = await sql`select ph.mime, ph.data from item_request_photo ph join item_request r on r.id = ph.request_id where ph.id = ${id} and r.enterprise_id = ${u.enterpriseId}`;
  if (!p) return new Response('Not found', { status: 404 });
  return new Response(p.data, { headers: { 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=300' } });
}
