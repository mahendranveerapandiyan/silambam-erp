import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { loadAuction, auctionRole, eligibilityOf, levelLabel, teamBalances } from '@/lib/auction';
import { Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { saveSquadEntries } from '@/app/(app)/auctions/actions';

/** The team's squad: every player it owns, entered in any category they are eligible for (owners / co-owners and the auctioneer). */
export default async function Squad({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const a = await loadAuction(id, u.enterpriseId);
  if (!a) notFound();
  const role = await auctionRole(u, id);
  if (!role.auctioneer && !role.teams.length) notFound();
  const teams = (await teamBalances(a)).filter((t) => role.auctioneer || role.teams.includes(t.team_id));
  const team = teams.find((t) => t.team_id === s(sp.team)) ?? teams[0];
  if (!team) notFound();
  const el = await eligibilityOf(u.enterpriseId, String(a.competition_id));
  const owned = await sql`select p.*, g.full_name guest_name, g.guest_number, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = p.person_id order by effective_start_date desc limit 1) person_name,
      (select assignment_number from assignment x where x.person_id = p.person_id and x.assignment_type = 'STUDENT' limit 1) number
    from cmp_auction_player p left join cmp_guest g on g.id = p.guest_id where p.auction_id = ${id} and p.team_id = ${team.team_id} and p.status_code in ('SOLD', 'RETAINED') order by person_name, guest_name`;
  // individual entries, and the members of this team's entries in team categories
  const entries = await sql`select e.comp_category_id, e.person_id, e.guest_id from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${a.competition_id} and e.status_code <> 'WITHDRAWN' and e.team_id is null
    union all select e.comp_category_id, m.person_id, null from cmp_entry e join cmp_entry_member m on m.entry_id = e.id and m.substitute_flag = 'N' join cmp_comp_category cc on cc.id = e.comp_category_id
      where cc.competition_id = ${a.competition_id} and e.status_code <> 'WITHDRAWN' and e.team_id = ${team.team_id}`;
  const counts = new Map<string, number>();
  const has = (p: any, ccId: unknown) => entries.some((e) => String(e.comp_category_id) === String(ccId) && (p.person_id ? String(e.person_id) === String(p.person_id) : String(e.guest_id) === String(p.guest_id)));
  const rows = [];
  for (const p of owned) {
    const fits = p.person_id ? el.student(String(p.person_id)) : el.guest((await sql`select * from cmp_guest where id = ${p.guest_id}`)[0]);
    for (const f of fits) if (has(p, f.k.id)) counts.set(String(f.k.id), (counts.get(String(f.k.id)) ?? 0) + 1);
    rows.push({ p, fits });
  }
  const back = `/auction-live/${id}/squad?team=${team.team_id}`;
  return (
    <main className="mx-auto max-w-7xl p-3 sm:p-6" style={{ background: 'var(--page-bg, #f1f5f9)' }}>
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <div><h1 className="text-xl font-bold sm:text-2xl">{team.name} – squad & categories</h1><div className="text-sm text-slate-500">{a.name} · {el.c.name}</div></div>
        <div className="ml-auto flex flex-wrap gap-2">{teams.length > 1 && teams.map((t) => <Link key={t.team_id} className={`btn btn-sm ${t.team_id === team.team_id ? 'btn-primary' : ''}`} href={`/auction-live/${id}/squad?team=${t.team_id}`}>{t.name}</Link>)}
          <Link className="btn btn-sm" href={`/auction-live/${id}`}>Auction board</Link></div>
      </header>
      <Flash sp={sp} />
      <p className="mb-3 text-sm text-slate-600">The team owns its players – enter each one in any category they are eligible for (ticked = entered). In a team category the ticked players are the members of the team’s entry. Untick to withdraw from a category that has not been played yet.</p>
      <form action={saveSquadEntries.bind(null, id, team.team_id)} className="card overflow-x-auto" data-squad-form>
        <Back to={back} />
        {rows.length ? <table className="tbl text-sm"><thead><tr><th>Player</th><th>Level</th>{el.cats.map((k) => <th key={k.id} className="text-center">{k.name}<div className="text-xs font-normal normal-case text-slate-500">{k.competition_type === 'TEAM' ? `team · ${counts.get(String(k.id)) ?? 0} member(s)${k.min_members ? ` of ${k.min_members}–${k.max_members ?? '?'}` : ''}` : `${counts.get(String(k.id)) ?? 0} entered`}</div></th>)}</tr></thead>
          <tbody>{rows.map(({ p, fits }) => { const key = p.person_id ? `p${p.person_id}` : `g${p.guest_id}`; return (
            <tr key={p.id} data-player={p.person_name ?? p.guest_name}><td className="font-medium">{p.person_name ?? p.guest_name}<div className="text-xs text-slate-500">{p.number ?? p.guest_number} · bought for {Number(p.price)}{p.status_code === 'RETAINED' ? ' (retained)' : ''}</div></td>
              <td className="text-xs">{levelLabel(p.level_code)}</td>
              {fits.map(({ k, e }) => <td key={k.id} className="text-center">{e.ok || has(p, k.id)
                ? <input type="checkbox" name="entry" value={`${key}:${k.id}`} defaultChecked={has(p, k.id)} aria-label={`${k.name}`} />
                : <span className="text-xs text-slate-400" title={e.why.join('; ')}>not eligible</span>}</td>)}</tr>); })}</tbody></table>
          : <Empty>No players yet – they are added when bought in the auction.</Empty>}
        {rows.length > 0 && <div className="mt-3 flex items-center gap-3"><button className="btn btn-primary">Save entries</button><Badge color="gray">{rows.length} player(s)</Badge></div>}
      </form>
    </main>
  );
}
