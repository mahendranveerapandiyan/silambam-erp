import { getUser } from '@/lib/auth';
import { liveState } from '@/lib/auction';

/** Live auction board: polled by the auctioneer's and owners' screens. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return Response.json({ error: 'Sign in again' }, { status: 401 });
  const st = await liveState(u, id);
  if (!st) return Response.json({ error: 'Not found' }, { status: 404 });
  return Response.json(st, { headers: { 'Cache-Control': 'no-store' } });
}
