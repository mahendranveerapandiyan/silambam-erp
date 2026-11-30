import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';

/** Opening a notification marks it read and goes to what it is about. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  const { id } = await params;
  const [n] = await sql`update notification set read_at = coalesce(read_at, now()) where id = ${id} and user_id = ${u.id} returning link`;
  // relative Location: stays on whatever host the user opened the app with
  const to = String(n?.link || '/notifications');
  return new Response(null, { status: 303, headers: { Location: to.startsWith('/') ? to : '/notifications' } });
}
