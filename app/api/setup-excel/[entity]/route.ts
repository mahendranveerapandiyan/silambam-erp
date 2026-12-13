import { getUser, can } from '@/lib/auth';
import { getEntity } from '@/lib/entities';
import { buildSetupWorkbook } from '@/lib/setupExcel';

/** Excel template of a setup page – empty, or (?data=1) with the current records. */
export async function GET(req: Request, { params }: { params: Promise<{ entity: string }> }) {
  const u = await getUser();
  const e = getEntity((await params).entity);
  if (!u || !e || !can(u, e.priv, 'WRITE')) return new Response('Forbidden', { status: 403 });
  const data = new URL(req.url).searchParams.get('data') === '1';
  const buf = await buildSetupWorkbook(u.enterpriseId, e, data);
  return new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${e.key}${data ? '-current' : '-template'}.xlsx"` } });
}
