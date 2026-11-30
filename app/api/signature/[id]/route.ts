import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

/** Receipt signature images – any signed-in user (they print on receipts). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  const { id } = await params;
  const [s] = await sql`select mime, data, enterprise_id from receipt_signature where id = ${id}`;
  if (!s || String(s.enterprise_id) !== String(u.enterpriseId)) return new Response('Not found', { status: 404 });
  return new Response(s.data, { headers: { 'Content-Type': s.mime, 'Cache-Control': 'private, max-age=60' } });
}
