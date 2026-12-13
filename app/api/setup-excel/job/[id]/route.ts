import { getUser, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getEntity } from '@/lib/entities';
import { setupReport, type SetupOutcome } from '@/lib/setupExcel';

/** Check report / results of a setup Excel upload. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u) return new Response('Forbidden', { status: 403 });
  const [j] = await sql`select * from bulk_job where id = ${id} and enterprise_id = ${u.enterpriseId} and person_kind = 'SETUP'`;
  const e = j ? getEntity(j.entity_key) : null;
  if (!j || !e || !can(u, e.priv, 'WRITE')) return new Response('Not found', { status: 404 });
  const checked = (j.rows as any[]).map((r) => r.check as SetupOutcome).filter(Boolean);
  const buf = await setupReport(e, checked, (j.results as SetupOutcome[] | null) ?? null);
  return new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${e.key}-${j.results ? 'results' : 'check'}-${id}.xlsx"` } });
}
