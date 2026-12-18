import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Field, Empty, type SP } from '@/components/ui';
import { createAuction } from './actions';

const STATUS_COLOR: Record<string, string> = { DRAFT: 'gray', LIVE: 'green', PAUSED: 'amber', CLOSED: 'purple' };

/** Auctions: player auctions of competitions (auctioneers) and the ones where I own / co-own a team. */
export default async function Auctions({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv(['CD_AUCTION_PRV', 'CD_AUCTION_BID_PRV', 'CD_COMPETITION_ENTRY_PRV']);
  const registers = can(u, 'CD_AUCTION_PRV', 'WRITE') || can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
  const sp = await searchParams;
  const auctioneer = can(u, 'CD_AUCTION_PRV', 'WRITE');
  const rows = await sql`select a.id, a.name, a.status_code, a.auction_date, c.name competition,
      (select count(*) from cmp_auction_team t where t.auction_id = a.id)::int teams,
      (select count(*) from cmp_auction_player p where p.auction_id = a.id)::int players,
      (select count(*) from cmp_auction_player p where p.auction_id = a.id and p.status_code in ('SOLD', 'RETAINED'))::int sold,
      (select string_agg(tm.name, ', ') from cmp_auction_team t join cmp_team tm on tm.id = t.team_id where t.auction_id = a.id and (t.owner_user_id = ${u.id} or t.co_owner_user_id = ${u.id})) my_teams
    from cmp_auction a join cmp_competition c on c.id = a.competition_id
    where a.enterprise_id = ${u.enterpriseId} ${can(u, 'CD_AUCTION_PRV', 'READ') || registers ? sql`` : sql`and exists (select 1 from cmp_auction_team t where t.auction_id = a.id and (t.owner_user_id = ${u.id} or t.co_owner_user_id = ${u.id}))`}
    order by a.id desc`;
  const comps = auctioneer ? await sql`select id, name, start_date from cmp_competition where enterprise_id = ${u.enterpriseId} and status_code <> 'CANCELLED' order by start_date desc` : [];
  const prev = auctioneer ? await sql`select id, name from cmp_auction where enterprise_id = ${u.enterpriseId} order by id desc` : [];
  return (
    <div className="max-w-6xl">
      <PageHeader title="Auctions" subtitle="Team owners bid for the registered players of a competition. The players bought play for the team, and the team points table counts their matches." />
      <Flash sp={sp} />
      {auctioneer && (
        <form action={createAuction} className="card mb-4 grid gap-3 sm:grid-cols-5" data-new-auction>
          <Back to="/auctions" />
          <Field label="Auction name *" className="sm:col-span-2"><input name="name" required className="input" placeholder="e.g. Challenger Series 2026 – Player Auction" /></Field>
          <Field label="Competition *"><select name="competition_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{comps.map((c) => <option key={c.id} value={String(c.id)}>{c.name} ({fmtDate(c.start_date)})</option>)}</select></Field>
          <Field label="Auction date"><input type="date" name="auction_date" className="input" /></Field>
          <Field label="Previous season" help="for retentions"><select name="previous_auction_id" className="input"><option value="">— none —</option>{prev.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}</select></Field>
          <div className="sm:col-span-5"><button className="btn btn-primary">Create auction</button></div>
        </form>
      )}
      <div className="card">
        {rows.length ? <table className="tbl"><thead><tr><th>Auction</th><th>Competition</th><th>Date</th><th>Teams</th><th>Players</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td className="font-medium">{auctioneer || can(u, 'CD_AUCTION_PRV', 'READ') ? <Link className="link" href={`/auctions/${r.id}`}>{r.name}</Link> : r.name}{r.my_teams && <div className="text-xs text-slate-500">My team: {r.my_teams}</div>}</td>
            <td>{r.competition}</td><td>{fmtDate(r.auction_date)}</td><td>{r.teams}</td><td>{r.sold} / {r.players} bought</td><td><Badge color={STATUS_COLOR[r.status_code]}>{r.status_code}</Badge></td>
            <td className="whitespace-nowrap">{registers && r.status_code !== 'CLOSED' && <Link className="btn btn-sm mr-1" href={`/auctions/${r.id}/register`} data-register-link>Register players</Link>}{(can(u, 'CD_AUCTION_PRV', 'READ') || r.my_teams) && <Link className="btn btn-sm btn-primary" href={`/auction-live/${r.id}`}>{r.status_code === 'LIVE' ? 'Join live' : 'Open board'}</Link>}</td></tr>)}</tbody></table> : <Empty>No auctions yet.</Empty>}
      </div>
    </div>
  );
}
