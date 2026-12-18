import { getUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { liveStep, auctionRole, type LiveAction } from '@/lib/auction';

/** A live step: a bid (owner or auctioneer) or an auctioneer control; ACK = an owner accepts the rules. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  const { id } = await params;
  if (!u || !/^\d+$/.test(id)) return Response.json({ ok: false, message: 'Sign in again' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  try {
    if (body.kind === 'ACK') {
      const role = await auctionRole(u, id);
      if (!role.teams.length) throw new Error('Only owners / co-owners accept the rules');
      await sql`update cmp_auction_team set acknowledged_at = now(), acknowledged_by = ${u.displayName} where auction_id = ${id} and team_id in ${sql(role.teams)} and acknowledged_at is null`;
      return Response.json({ ok: true, message: 'Thank you – your acceptance of the rules is recorded.' });
    }
    if (!['BID', 'NEXT', 'SELL', 'UNSOLD', 'UNDO', 'START', 'PAUSE'].includes(body.kind)) throw new Error('Unknown step');
    const step = { kind: body.kind, teamId: body.teamId ? String(body.teamId) : undefined, amount: body.amount ? Number(body.amount) : undefined, playerId: body.playerId ? String(body.playerId) : undefined } as LiveAction;
    const message = await liveStep(u, id, step);
    return Response.json({ ok: !message.startsWith('REFUSED'), message });
  } catch (e) {
    return Response.json({ ok: false, message: (e as Error).message });
  }
}
