import { getUser, canAny } from '@/lib/auth';
import { searchStudents } from '@/lib/siblings';

/** Sibling picker on the admission form: students by number, person number, name or a parent's mobile. */
export async function GET(req: Request) {
  const u = await getUser();
  if (!u || !canAny(u, ['CD_STUDENT_DIRECTORY_PRV', 'CD_STUDENT_ADMISSION_PRV', 'CD_ADMISSION_FORM_PRV'])) return new Response('Forbidden', { status: 403 });
  const q = new URL(req.url).searchParams.get('q')?.trim() ?? '';
  if (q.length < 2) return Response.json([]);
  return Response.json(await searchStudents(u.enterpriseId, q));
}
