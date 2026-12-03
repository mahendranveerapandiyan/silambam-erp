import { sql } from '@/lib/db';
import { getUser, canAny } from '@/lib/auth';

/** Documents attached to a customer / supplier. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u || !canAny(u, ['CD_CUSTOMER_PRV', 'CD_FINANCE_TXN_PRV'])) return new Response('Forbidden', { status: 403 });
  const { id } = await params;
  const [d] = await sql`select d.mime, d.data, d.file_name from customer_document d join customer c on c.id = d.customer_id where d.id = ${id} and c.enterprise_id = ${u.enterpriseId}`;
  if (!d) return new Response('Not found', { status: 404 });
  return new Response(d.data, { headers: { 'Content-Type': d.mime, 'Content-Disposition': `inline; filename="${String(d.file_name ?? 'document').replace(/[^\w.\-]/g, '_')}"`, 'Cache-Control': 'private, max-age=300' } });
}
