import { sql } from '@/lib/db';
import { getUser, canAny } from '@/lib/auth';

/** Bills attached to finance entries – finance users of the enterprise. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u || !canAny(u, ['CD_FINANCE_TXN_PRV', 'CD_FINANCE_REPORT_PRV', 'CD_SUPPLIER_PRV'])) return new Response('Forbidden', { status: 403 });
  const { id } = await params;
  const [a] = await sql`select mime, data, file_name from finance_attachment where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!a) return new Response('Not found', { status: 404 });
  return new Response(a.data, { headers: { 'Content-Type': a.mime, 'Content-Disposition': `inline; filename="${String(a.file_name ?? 'bill').replace(/[^\w.\-]/g, '_')}"`, 'Cache-Control': 'private, max-age=300' } });
}
