import { getUser } from '@/lib/auth';
import { saveSubscription } from '@/lib/push';

/** Remember this browser / phone for the signed-in person's notifications. */
export async function POST(req: Request) {
  const u = await getUser();
  if (!u) return new Response('Forbidden', { status: 403 });
  try {
    await saveSubscription(String(u.id), await req.json(), req.headers.get('user-agent'));
    return Response.json({ ok: true });
  } catch {
    return new Response('Bad request', { status: 400 });
  }
}
