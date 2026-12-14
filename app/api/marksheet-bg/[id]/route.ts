import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** A marksheet template's uploaded design. Pages add ?v=<last update> so a new upload shows at once. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return new Response('Forbidden', { status: 403 });
  const [t] = await sql`select bg_mime, bg_data from marksheet_template where id = ${id} and enterprise_id = ${u.enterpriseId} and bg_data is not null`;
  if (!t) return new Response('Not found', { status: 404 });
  const v = new URL(req.url).searchParams.get('v');
  return new Response(t.bg_data, { headers: { 'Content-Type': t.bg_mime, 'Cache-Control': v ? 'private, max-age=31536000, immutable' : 'private, no-cache' } });
}
