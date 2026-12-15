import { vapidKeys } from '@/lib/push';
import { getUser } from '@/lib/auth';

/** The public key browsers need to turn on push notifications. */
export async function GET() {
  if (!(await getUser())) return new Response('Forbidden', { status: 403 });
  return Response.json({ key: (await vapidKeys()).publicKey });
}
