import { getUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { notify } from '@/lib/notifications';

/** A test notification to the signed-in person (bell + their phones / browsers). */
export async function POST() {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  const [{ n }] = await sql`select count(*)::int n from push_subscription where user_id = ${u.id}`;
  await notify(sql, u.enterpriseId, [u.id], { category: 'INFO', title: 'Test notification', body: `Notifications are working on ${n} device(s).`, link: u.roles.some((r) => r === 'PARENT' || r === 'STUDENT') ? '/portal/notifications' : '/notifications', actor: 'caMpus dAy' });
  return Response.json({ ok: true, devices: n });
}
