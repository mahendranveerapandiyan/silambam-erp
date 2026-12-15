import { getUser } from '@/lib/auth';
import { removeSubscription } from '@/lib/push';

export async function POST(req: Request) {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  const { endpoint } = await req.json().catch(() => ({}));
  if (typeof endpoint === 'string') await removeSubscription(String(u.id), endpoint);
  return Response.json({ ok: true });
}
