import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate } from '@/lib/util';
import { loadAuction, auctionPlayers } from '@/lib/auction';
import { loadCompetition, compCategories, registrableStudents, eligible, ruleNamer, managesAll } from '@/lib/cmpCompetition';
import type { Rule } from '@/lib/tournament';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { CheckAll, ConfirmButton } from '@/components/client';
import { registerAuctionPlayers, unregisterAuctionPlayer } from '../../actions';

/** Auction › Register players: masters register their own students, admins / auctioneers anyone, into the auction pool. */
export default async function RegisterPlayers({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_AUCTION_PRV', 'CD_COMPETITION_ENTRY_PRV', 'CD_COMPETITION_PRV']);
  const { id } = await params;
  const sp = await searchParams;
  const a = await loadAuction(id, u.enterpriseId);
  if (!a) notFound();
  const c = await loadCompetition(String(a.competition_id), u.enterpriseId);
  if (!c) notFound();
  const admin = can(u, 'CD_AUCTION_PRV', 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
  const canReg = admin || can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE');
  const open = a.status_code !== 'CLOSED' && (admin || a.status_code === 'DRAFT');
  const acs = await sql`select * from cmp_auction_category where auction_id = ${id}`;
  const cats = (await compCategories(c)).filter((k) => acs.some((x) => String(x.comp_category_id) === String(k.id)));
  const rules = await sql`select r.*, cc.id cc_id from cmp_category_rule r join cmp_comp_category cc on cc.category_id = r.category_id where cc.competition_id = ${c.id}`;
  const describe = await ruleNamer(u.enterpriseId);
  const students = await registrableStudents(u, c);
  const players = await auctionPlayers(id);
  const inPool = new Map(players.filter((p) => p.person_id).map((p) => [String(p.person_id), p]));
  const mineIds = new Set(students.map((x) => String(x.row.person_id)));
  const q = (s(sp.q) ?? '').toLowerCase();
  const rows = students.filter((x) => !inPool.has(String(x.row.person_id)) && (!q || `${x.row.full_name} ${x.row.assignment_number}`.toLowerCase().includes(q))).map((x) => {
    const fits = cats.map((k) => ({ k, e: eligible(rules.filter((r) => String(r.cc_id) === String(k.id)) as unknown as Rule[], x.facts, describe) }));
    return { x, ok: fits.filter((f) => f.e.ok).map((f) => f.k), why: fits.map((f) => `${f.k.name}: ${f.e.why.join('; ')}`).join(' · ') };
  });
  const ready = rows.filter((r) => r.ok.length), notOk = rows.filter((r) => !r.ok.length);
  const entered = new Set((await sql`select e.comp_category_id || ':' || e.person_id k from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${c.id} and e.person_id is not null and e.status_code <> 'WITHDRAWN'`).map((r) => r.k as string));
  const inPoolGuests = new Set(players.filter((p) => p.guest_id).map((p) => String(p.guest_id)));
  const guests = admin ? (await sql`select e.comp_category_id, g.id, g.full_name, g.guest_number, sc.name school from cmp_entry e join cmp_guest g on g.id = e.guest_id left join cmp_school sc on sc.id = g.school_id
    join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${c.id} and e.status_code <> 'WITHDRAWN' order by g.full_name`).filter((g) => !inPoolGuests.has(String(g.id))) : [];
  const fmtBase = (k: any) => { const ac = acs.find((x) => String(x.comp_category_id) === String(k.id)); return ac ? `base ${Number(ac.base_normal)} · state match ${Number(ac.base_state)}` : ''; };
  const myPool = players.filter((p) => admin || mineIds.has(String(p.person_id ?? '')));
  const back = `/auctions/${id}/register${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={`Register players – ${a.name}`} subtitle={`${c.name} · auction ${fmtDate(a.auction_date) || 'date to be set'} · ${managesAll(u) ? 'all students' : 'your students'}`}
        actions={<>{can(u, 'CD_AUCTION_PRV') && <Link className="btn" href={`/auctions/${id}?tab=pool`}>Auction</Link>}<Link className="btn" href="/auctions">All auctions</Link></>} />
      <Flash sp={sp} />
      {!open && <div className="card mb-4 bg-amber-50 text-sm">{a.status_code === 'CLOSED' ? 'The auction is closed.' : 'The auction has started – only the auctioneer can add players now.'}</div>}
      {!cats.length && <div className="card mb-4 text-sm">The auction has no categories yet.</div>}
      {canReg && open && cats.length > 0 && (
        <form action={registerAuctionPlayers.bind(null, id)} className="mb-4 space-y-4" data-register-players>
          <Back to={back} />
          <p className="muted">Every student who falls under an auction category is listed in that category. Tick the players and send them to the pool. A student not yet entered in the competition is entered (and the category fee added) when sent.</p>
          {cats.map((k) => {
            const list = ready.filter((r) => r.ok.some((x) => String(x.id) === String(k.id)));
            const gs = guests.filter((g) => String(g.comp_category_id) === String(k.id));
            const pooled = players.filter((p) => String(p.comp_category_id) === String(k.id)).length;
            return (
              <div key={k.id} className="card" data-category={k.name}>
                <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">{k.name}</h2>
                  <Badge color="blue">{list.length + gs.length} can be sent</Badge><Badge color="gray">{pooled} in the pool</Badge><span className="muted text-sm">{fmtBase(k)}</span></div>
                {list.length || gs.length ? <table className="tbl text-sm"><thead><tr><th className="w-8"><CheckAll name={`pick_${k.id}`} /></th><th>Player</th><th>Gender / age</th><th>Competition entry</th><th>Played a state match</th></tr></thead>
                  <tbody>
                    {list.map(({ x, ok }) => { const pid = String(x.row.person_id); return (
                      <tr key={pid} data-student={x.row.full_name}><td><input type="checkbox" name={`pick_${k.id}`} value={`p${pid}`} /></td>
                        <td className="font-medium">{x.row.full_name}<div className="text-xs text-slate-500">{x.row.assignment_number}{ok.length > 1 ? ` · also fits ${ok.filter((o) => String(o.id) !== String(k.id)).map((o) => o.name).join(', ')}` : ''}</div></td>
                        <td className="text-xs">{[x.facts.GENDER, x.facts.AGE !== null && x.facts.AGE !== undefined ? `${x.facts.AGE} yrs` : null].filter(Boolean).join(' · ')}</td>
                        <td>{entered.has(`${k.id}:${pid}`) ? <Badge color="green">Entered</Badge> : <span className="text-xs text-slate-500">entered when sent</span>}</td>
                        <td><label className="flex items-center gap-2"><input type="checkbox" name={`state_${k.id}_p${pid}`} value="Y" /> Yes</label></td></tr>); })}
                    {gs.map((g) => <tr key={`g${g.id}`} data-guest={g.full_name}><td><input type="checkbox" name={`pick_${k.id}`} value={`g${g.id}`} /></td>
                      <td className="font-medium">{g.full_name}<div className="text-xs text-slate-500">{g.guest_number} · <span className="rounded bg-amber-100 px-1 text-amber-800">Guest – {g.school}</span></div></td><td /><td><Badge color="green">Entered</Badge></td>
                      <td><label className="flex items-center gap-2"><input type="checkbox" name={`state_${k.id}_g${g.id}`} value="Y" /> Yes</label></td></tr>)}
                  </tbody></table> : <Empty>Nobody left to send in this category.</Empty>}
              </div>);
          })}
          {ready.length + guests.length > 0 && <div className="sticky bottom-0 flex items-center gap-3 rounded-lg border bg-white p-3 shadow"><button className="btn btn-primary" data-send>Send ticked players to the pool</button><span className="muted text-sm">A player fitting two categories is ticked in one only.</span></div>}
          {notOk.length > 0 && <details className="card text-sm"><summary className="cursor-pointer text-slate-600">{notOk.length} student(s) do not fall under any auction category</summary>
            <ul className="mt-2 list-disc pl-5">{notOk.map((r) => <li key={String(r.x.row.person_id)}>{r.x.row.full_name} – {r.why}</li>)}</ul></details>}
        </form>
      )}
      <form className="mb-3 flex gap-2" method="get"><input name="q" defaultValue={q} className="input max-w-xs" placeholder="Search a student" /><button className="btn">Search</button></form>
      <div className="card" data-registered>
        <h2 className="h2">{admin ? 'All players in the pool' : 'Your players in the pool'} ({myPool.length})</h2>
        {myPool.length ? <table className="tbl text-sm"><thead><tr><th>Player</th><th>Category</th><th>State</th><th>Base credit</th><th>Status</th><th /></tr></thead>
          <tbody>{myPool.map((p) => <tr key={p.id}><td className="font-medium">{p.name}<div className="text-xs text-slate-500">{p.number}</div></td><td>{p.category_name}</td><td>{p.state_flag === 'Y' ? 'Yes' : 'No'}</td><td>{Number(p.base_credit)}</td>
            <td><Badge color={p.status_code === 'POOL' ? 'gray' : p.status_code === 'SOLD' ? 'green' : 'amber'}>{p.status_code}</Badge>{p.team_name ? ` ${p.team_name}` : ''}</td>
            <td>{canReg && open && p.status_code === 'POOL' && String(a.current_player_id ?? '') !== String(p.id) && <form action={unregisterAuctionPlayer.bind(null, id, String(p.id))}><Back to={back} /><ConfirmButton className="btn btn-sm" message={`Take ${p.name} out of the auction?`}>Remove</ConfirmButton></form>}</td></tr>)}</tbody></table>
          : <Empty>No players yet.</Empty>}
      </div>
    </div>
  );
}
