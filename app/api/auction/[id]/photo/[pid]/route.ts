import { getUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { auctionRole } from '@/lib/auction';

/** Photo of a player in an auction – for the auctioneer and the owners of that auction. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; pid: string }> }) {
  const u = await getUser();
  const { id, pid } = await params;
  if (!u || !/^\d+$/.test(id) || !/^\d+$/.test(pid)) return new Response('Forbidden', { status: 403 });
  const [a] = await sql`select 1 from cmp_auction where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!a || !(await auctionRole(u, id)).viewer) return new Response('Forbidden', { status: 403 });
  const [p] = await sql`select coalesce(ph.mime, g.photo_mime) mime, coalesce(ph.data, g.photo_data) data from cmp_auction_player x
    left join person_photo ph on ph.person_id = x.person_id left join cmp_guest g on g.id = x.guest_id where x.id = ${pid} and x.auction_id = ${id}`;
  if (!p?.data) return new Response('Not found', { status: 404 });
  return new Response(p.data, { headers: { 'Content-Type': p.mime ?? 'image/jpeg', 'Cache-Control': 'private, max-age=300' } });
}
