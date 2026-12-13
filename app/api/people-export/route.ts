import { getUser, can } from '@/lib/auth';
import { exportPeople } from '@/lib/massActions';

/** Directory › Mass action › Export: the ticked students / staff as an Excel sheet. */
export async function GET(req: Request) {
  const u = await getUser();
  const sp = new URL(req.url).searchParams;
  const kind = sp.get('kind') === 'STAFF' ? 'STAFF' : 'STUDENT';
  if (!u || !can(u, kind === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV', 'WRITE')) return new Response('Forbidden', { status: 403 });
  const data = await exportPeople(u, kind, sp.getAll('ids'));
  return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${kind === 'STUDENT' ? 'students' : 'staff'}-export.xlsx"` } });
}
