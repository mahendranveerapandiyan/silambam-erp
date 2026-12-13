import { getUser, can } from '@/lib/auth';
import { buildTemplate } from '@/lib/bulkPeople';

/** The Excel template for Students / Staff › Bulk Upload. */
export async function GET(req: Request) {
  const u = await getUser();
  const kind = new URL(req.url).searchParams.get('kind') === 'STAFF' ? 'STAFF' : 'STUDENT';
  if (!u || !can(u, kind === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV', 'WRITE')) return new Response('Forbidden', { status: 403 });
  const data = await buildTemplate(u.enterpriseId, kind);
  return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${kind === 'STUDENT' ? 'students' : 'staff'}-upload-template.xlsx"` } });
}
