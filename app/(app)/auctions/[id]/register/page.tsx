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
        <form action={registerAuctionPlayers.bind(null, id)} className="card mb-4" data-register-players>
          <Back to={back} />
          <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">Students who can be registered ({ready.length})</h2>
            <span className="muted">Registering also enters the student in the competition category (and adds its fee) if not entered yet.</span></div>
          {ready.length ? <table className="tbl text-sm"><thead><tr><th className="w-8"><CheckAll name="person_ids" /></th><th>Student</th><th>Category</th><th>Played a state match</th></tr></thead>
            <tbody>{ready.map(({ x, ok }) => { const pid = String(x.row.person_id); return (
              <tr key={pid} data-student={x.row.full_name}><td><input type="checkbox" name="person_ids" value={pid} /></td><td className="font-medium">{x.row.full_name}<div className="text-xs text-slate-500">{x.row.assignment_number}</div></td>
                <td>{ok.length === 1 ? <><input type="hidden" name={`cat_${pid}`} value={String(ok[0].id)} />{ok[0].name}</> : <select name={`cat_${pid}`} className="input" defaultValue={String(ok[0].id)}>{ok.map((k) => <option key={k.id} value={String(k.id)}>{k.name}</option>)}</select>}</td>
                <td><label className="flex items-center gap-2"><input type="checkbox" name={`state_${pid}`} value="Y" /> Yes</label></td></tr>); })}</tbody></table>
            : <Empty>No students left to register.</Empty>}
          {ready.length > 0 && <button className="btn btn-primary mt-3">Register ticked players</button>}
          {notOk.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-slate-600">{notOk.length} not eligible for any auction category</summary>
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
