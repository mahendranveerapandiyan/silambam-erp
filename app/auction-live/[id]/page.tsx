import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { liveState, auctionRole } from '@/lib/auction';
import { LiveBoard } from '@/components/auction/LiveBoard';

/** Live auction board – outside the main layout, so owners who are parents (portal users) can join too; also good on a projector. */
export default async function AuctionLive({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const st = await liveState(u, id);
  if (!st) notFound();
  const role = await auctionRole(u, id);
  const [pending] = role.teams.length ? await sql`select 1 from cmp_auction_team where auction_id = ${id} and team_id in ${sql(role.teams)} and acknowledged_at is null` : [];
  return <main className="min-h-screen" style={{ background: 'var(--page-bg, #f1f5f9)' }}><LiveBoard auctionId={id} initial={st} needsAck={!!pending} /></main>;
}
