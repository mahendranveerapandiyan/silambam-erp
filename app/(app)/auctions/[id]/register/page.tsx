import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate } from '@/lib/util';
import { guestFacts } from '@/lib/cmpGuests';
import { loadAuction, auctionPlayers, eligibilityOf, LEVELS, levelLabel } from '@/lib/auction';
import { loadCompetition, compCategories, registrableStudents, eligible, ruleNamer, managesAll } from '@/lib/cmpCompetition';
import type { Rule } from '@/lib/tournament';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { CheckAll, ConfirmButton } from '@/components/client';
import { registerAuctionPlayers, unregisterAuctionPlayer } from '../../actions';

/** Auction › Register players: masters register their own students, admins / auctioneers anyone, into the auction pool. */
export default async function RegisterPlayers({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_AUCTION_PRV', 'CD_COMPETITION_ENTRY_PRV', 'CD_COMPETITION_PRV', 'CD_COMPETITION_GUEST_PRV']);
  const { id } = await params;
  const sp = await searchParams;
  const a = await loadAuction(id, u.enterpriseId);
  if (!a) notFound();
  const c = await loadCompetition(String(a.competition_id), u.enterpriseId);
  if (!c) notFound();
  const admin = can(u, 'CD_AUCTION_PRV', 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
  const guestsOk = admin || can(u, 'CD_COMPETITION_GUEST_PRV', 'WRITE');
  const canReg = admin || guestsOk || can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE');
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
  const inPoolGuests = new Set(players.filter((p) => p.guest_id).map((p) => String(p.guest_id)));
  const el = await eligibilityOf(u.enterpriseId, String(c.id));
  // guest participants (other schools): every active guest who falls under an auction category – no competition entry needed
  const guestRows = guestsOk ? (await sql`select g.*, sc.name school from cmp_guest g left join cmp_school sc on sc.id = g.school_id
    where g.enterprise_id = ${u.enterpriseId} and g.active_flag = 'Y' order by g.full_name`).filter((g) => !inPoolGuests.has(String(g.id)) && (!q || `${g.full_name} ${g.guest_number} ${g.school ?? ''}`.toLowerCase().includes(q)))
    .map((g) => ({ g, age: guestFacts(g, c.start_date).AGE, ok: el.guest(g).filter((f) => f.e.ok && cats.some((k) => String(k.id) === String(f.k.id))).map((f) => f.k) })).filter((x) => x.ok.length) : [];
  const fmtBase = (k: any) => { const ac = acs.find((x) => String(x.comp_category_id) === String(k.id)); return ac ? `normal ${Number(ac.base_normal)} · state ${Number(ac.base_state)} · national ${Number(ac.base_national ?? ac.base_state)} · international ${Number(ac.base_international ?? ac.base_national ?? ac.base_state)}` : ''; };
  const myPool = players.filter((p) => admin || mineIds.has(String(p.person_id ?? '')) || (guestsOk && p.guest_id));
  const back = `/auctions/${id}/register${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  // each player once, listed under the first auction category they fall under
  const groups = cats.map((k) => ({ k, students: ready.filter((r) => String(r.ok[0].id) === String(k.id)), guests: guestRows.filter((x) => String(x.ok[0].id) === String(k.id)) }));
  const row = (key: string, name: string, sub: string, ok: any[], extra?: string) => (
    <tr key={key} data-student={name}><td><input type="checkbox" name="pick" value={key} /></td>
      <td className="font-medium">{name}<div className="text-xs text-slate-500">{sub}</div></td>
      <td className="text-xs">{extra}</td>
      <td><div className="flex flex-wrap gap-1">{ok.map((k) => <span key={k.id} className="rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800">{k.name}</span>)}</div></td>
      <td>{ok.length > 1 ? <select name={`base_${key}`} className="input" defaultValue={String(ok[0].id)}>{ok.map((k) => <option key={k.id} value={String(k.id)}>{k.name}</option>)}</select> : <span className="text-xs">{ok[0].name}</span>}</td>
      <td><select name={`level_${key}`} className="input" defaultValue="NONE">{LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td></tr>);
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
          <p className="muted">Players are bought by a team, not for one category: the team can enter them in every category they fall under (shown in blue). Each player is listed once, under their first category. Choose the category whose base credit applies and the player’s level, tick, and send to the pool.</p>
          {groups.map(({ k, students: list, guests: gs }) => (
            <div key={k.id} className="card" data-category={k.name}>
              <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">{k.name}</h2><Badge color="blue">{list.length + gs.length} to send</Badge>
                <Badge color="gray">{players.filter((p) => String(p.comp_category_id) === String(k.id)).length} in the pool</Badge><span className="muted text-xs">base credit: {fmtBase(k)}</span></div>
              {list.length || gs.length ? <table className="tbl text-sm"><thead><tr><th className="w-8"><CheckAll name="pick" /></th><th>Player</th><th>Gender / age</th><th>Can play</th><th>Base credit from</th><th>Level</th></tr></thead>
                <tbody>{list.map(({ x, ok }) => row(`p${x.row.person_id}`, x.row.full_name, x.row.assignment_number, ok, [x.facts.GENDER, x.facts.AGE !== null && x.facts.AGE !== undefined ? `${x.facts.AGE} yrs` : null].filter(Boolean).join(' · ')))}
                  {gs.map(({ g, ok, age }) => row(`g${g.id}`, g.full_name, `${g.guest_number} · Guest – ${g.school ?? 'other school'}`, ok, [g.gender_code, age !== null && age !== undefined ? `${age} yrs` : null].filter(Boolean).join(' · ')))}</tbody></table>
                : <Empty>Nobody left to send.</Empty>}
            </div>))}
          {ready.length + guestRows.length > 0 && <div className="sticky bottom-0 flex items-center gap-3 rounded-lg border bg-white p-3 shadow"><button className="btn btn-primary" data-send>Send ticked players to the pool</button></div>}
          {notOk.length > 0 && <details className="card text-sm"><summary className="cursor-pointer text-slate-600">{notOk.length} student(s) do not fall under any auction category</summary>
            <ul className="mt-2 list-disc pl-5">{notOk.map((r) => <li key={String(r.x.row.person_id)}>{r.x.row.full_name} – {r.why}</li>)}</ul></details>}
        </form>
      )}
      <form className="mb-3 flex gap-2" method="get"><input name="q" defaultValue={q} className="input max-w-xs" placeholder="Search a student" /><button className="btn">Search</button></form>
      <div className="card" data-registered>
        <h2 className="h2">{admin ? 'All players in the pool' : 'Your players in the pool'} ({myPool.length})</h2>
        {myPool.length ? <table className="tbl text-sm"><thead><tr><th>Player</th><th>Can play</th><th>Level</th><th>Base credit</th><th>Status</th><th /></tr></thead>
          <tbody>{myPool.map((p) => <tr key={p.id}><td className="font-medium">{p.name}<div className="text-xs text-slate-500">{p.number}</div></td><td className="text-xs">{p.eligible_names || p.category_name}</td><td>{levelLabel(p.level_code)}</td><td>{Number(p.base_credit)}</td>
            <td><Badge color={p.status_code === 'POOL' ? 'gray' : p.status_code === 'SOLD' ? 'green' : 'amber'}>{p.status_code}</Badge>{p.team_name ? ` ${p.team_name}` : ''}</td>
            <td>{canReg && open && p.status_code === 'POOL' && String(a.current_player_id ?? '') !== String(p.id) && <form action={unregisterAuctionPlayer.bind(null, id, String(p.id))}><Back to={back} /><ConfirmButton className="btn btn-sm" message={`Take ${p.name} out of the auction?`}>Remove</ConfirmButton></form>}</td></tr>)}</tbody></table>
          : <Empty>No players yet.</Empty>}
      </div>
    </div>
  );
}
