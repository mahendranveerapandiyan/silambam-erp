import { getUser, can } from '@/lib/auth';
import { buildUpdateWorkbook } from '@/lib/peopleUpdateExcel';

/** Correct / update from Excel: the current records (all active ones, or the ticked ids) as the sheet to change. */
export async function GET(req: Request) {
  const u = await getUser();
  const sp = new URL(req.url).searchParams;
  const kind = sp.get('kind') === 'STAFF' ? 'STAFF' : 'STUDENT';
  if (!u || !can(u, kind === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV', 'WRITE')) return new Response('Forbidden', { status: 403 });
  const ids = sp.getAll('ids').filter((x) => /^\d+$/.test(x));
  const data = await buildUpdateWorkbook(u, kind, ids.length ? ids.slice(0, 1000) : null);
  return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${kind === 'STUDENT' ? 'students' : 'staff'}-current-data.xlsx"` } });
}
