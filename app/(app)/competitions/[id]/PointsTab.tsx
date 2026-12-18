import Link from 'next/link';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { pointsTable, TIE_BREAKS } from '@/lib/pointsTable';
import { Back, Field, Empty } from '@/components/ui';
import { savePointsConfig, addFairplay, deleteFairplay, savePlayTeams } from '../pointsActions';
import { saveMatchRules } from '../matchActions';
import { matchRules, REVIEW_PROCESSES } from '@/lib/matchRules';

const SOURCE: Record<string, string> = { PARTICIPATION: 'Full matches', OVERPLAY: 'Match limit', PLACE: 'Place', AUCTION_OVERBID: 'Auction – over-credit bid', AUCTION_MANDATORY: 'Auction – mandatory category', AUCTION_CONDUCT: 'Auction – conduct', CONDUCT: 'Conduct', MANUAL: 'Manual' };

/** Competition › Points Table: team standings over the whole competition (winning points + fair play, net average). */
export async function PointsTab({ c, organiser, back, team }: { c: Record<string, any>; organiser: boolean; back: string; team: string | null }) {
  const { cfg, rows, cats } = await pointsTable(c);
  const compTeams = await sql`select t.id, t.name from cmp_competition_team ct join cmp_team t on t.id = ct.team_id where ct.competition_id = ${c.id} order by t.name`;
  const auctions = await sql`select id, name, status_code from cmp_auction where competition_id = ${c.id} order by id`;
  const marks = await sql`select f.*, t.name team from cmp_fairplay f join cmp_team t on t.id = f.team_id where f.competition_id = ${c.id} and f.auction_id is null order by f.creation_date desc`;
  const individuals = organiser ? await sql`select e.id, e.play_team_id, k.name category, coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.person_id order by effective_start_date desc limit 1), g.full_name) name
    from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id join cmp_category k on k.id = cc.category_id left join cmp_guest g on g.id = e.guest_id
    where cc.competition_id = ${c.id} and e.team_id is null and e.status_code <> 'WITHDRAWN' order by k.name, name` : [];
  const sel = rows.find((r) => r.team_id === team);
  const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
  return (
    <div className="space-y-4">
      <div className="card overflow-x-auto" data-points-table>
        <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">Points Table</h2>
          <span className="muted">Total = winning points + fair play · ties: {cfg.tie_breaks.map((t) => TIE_BREAKS.find(([k]) => k === t)?.[1]).join(', ') || 'none'} · {cfg.categories.length ? `${cats.length} categories` : 'all categories'}</span>
          {auctions.map((a) => <Link key={a.id} className="btn btn-sm ml-auto" href={`/auctions/${a.id}`}>Auction: {a.name}</Link>)}</div>
        {rows.length ? <table className="tbl text-sm"><thead><tr><th>Pos</th><th>Team</th><th title="matches played">P</th><th>W</th><th>D</th><th>L</th><th>Win pts</th><th>Fair play +</th><th>Fair play −</th><th>Fair play</th><th className="bg-slate-100">Total</th><th>Scored</th><th>Conceded</th><th>Net avg</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.team_id} data-team-row={r.name} className={team === r.team_id ? 'bg-blue-50' : ''}>
            <td className="font-bold">{r.position}</td>
            <td><Link className="link flex items-center gap-2" href={`/competitions/${c.id}?tab=points&team=${r.team_id}`}>{r.logo && <img src={`/api/team-logo/${r.team_id}`} alt="" className="h-6 w-6 rounded object-contain" />}{r.name}</Link></td>
            <td>{r.played}</td><td>{r.won}</td><td>{r.drawn}</td><td>{r.lost}</td><td>{f2(r.win_points)}</td><td className="text-green-700">{r.fp_plus ? `+${f2(r.fp_plus)}` : 0}</td><td className="text-red-700">{f2(r.fp_minus)}</td><td>{f2(r.fairplay)}</td>
            <td className="bg-slate-100 text-base font-bold">{f2(r.total)}</td><td>{f2(r.scored)}</td><td>{f2(r.conceded)}</td><td>{r.net.toFixed(3)}</td></tr>)}</tbody></table>
          : <Empty>No teams yet. Teams come from the competition’s teams, an auction, or team entries.</Empty>}
        <p className="muted mt-2">Matches count from every category{cfg.categories.length ? ' chosen in the settings' : ''}: a bout won by a player of the team (bought in the auction or set below) or by a team entry. Net average = (points scored − points conceded){cfg.net_average === 'PER_MATCH' ? ' ÷ matches played' : ''}.</p>
      </div>

      {sel && <div className="card" data-ledger><h2 className="h2">{sel.name} – fair play and points detail</h2>
        {sel.ledger.length ? <table className="tbl text-sm"><tbody>{sel.ledger.map((l, i) => <tr key={i}><td className={l.points < 0 ? 'text-red-700' : 'text-green-700'}>{l.points > 0 ? '+' : ''}{l.points}</td><td>{l.reason}</td><td className="text-xs text-slate-500">{SOURCE[l.source] ?? l.source}</td></tr>)}</tbody></table> : <Empty>No fair play entries yet.</Empty>}</div>}

      {organiser && <div className="grid gap-4 lg:grid-cols-2">
        <form action={addFairplay.bind(null, String(c.id))} className="card grid content-start gap-3 sm:grid-cols-2" data-fairplay-form>
          <Back to={back} />
          <h2 className="h2 sm:col-span-2">Fair play mark</h2>
          <Field label="Team *"><select name="team_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{rows.map((r) => <option key={r.team_id} value={r.team_id}>{r.name}</option>)}</select></Field>
          <Field label="Points *" help="negative for a penalty"><input name="points" type="number" step="0.01" defaultValue={cfg.conduct_default} required className="input" /></Field>
          <Field label="Type"><select name="source" className="input"><option value="CONDUCT">Owner / co-owner / team conduct</option><option value="MANUAL">Other</option></select></Field>
          <Field label="Reason *"><input name="reason" required className="input" placeholder="e.g. Owner misconduct at the arena" /></Field>
          <div className="sm:col-span-2"><button className="btn btn-primary">Record</button></div>
          {marks.length > 0 && <table className="tbl text-sm sm:col-span-2"><tbody>{marks.map((m) => <tr key={m.id}><td>{m.team}</td><td className={Number(m.points) < 0 ? 'text-red-700' : 'text-green-700'}>{Number(m.points)}</td><td>{m.reason}</td><td className="text-xs">{fmtDateTime(m.creation_date)}</td>
            <td><button formAction={deleteFairplay.bind(null, String(c.id), String(m.id))} formNoValidate className="btn btn-sm">Remove</button></td></tr>)}</tbody></table>}
        </form>

        <form action={savePointsConfig.bind(null, String(c.id))} className="card space-y-3" data-points-config>
          <Back to={back} />
          <h2 className="h2">Points table settings</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Win"><input name="win" type="number" step="0.01" defaultValue={cfg.win} className="input" /></Field>
            <Field label="Draw"><input name="draw" type="number" step="0.01" defaultValue={cfg.draw} className="input" /></Field>
            <Field label="Loss"><input name="loss" type="number" step="0.01" defaultValue={cfg.loss} className="input" /></Field>
            <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" name="bye_win" value="Y" defaultChecked={cfg.bye_win} /> A bye counts as a win</label>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Fair play per player per full match"><input name="part_points" type="number" step="0.01" defaultValue={cfg.participation.points} className="input" /></Field>
            <Field label="… at most times per player"><input name="part_max" type="number" min="0" defaultValue={cfg.participation.max_per_player} className="input" /></Field>
            <Field label="Conduct mark (default)"><input name="conduct_default" type="number" step="0.01" defaultValue={cfg.conduct_default} className="input" /></Field>
            <Field label="Match limit per player" help="empty = no limit"><input name="op_max" type="number" min="1" defaultValue={cfg.overplay.max_matches ?? ''} className="input" /></Field>
            <Field label="Mark per match beyond the limit"><input name="op_penalty" type="number" step="0.01" max="0" defaultValue={cfg.overplay.penalty} className="input" /></Field>
            <Field label="Last knockout rounds not counted" help="2 = semi-finals and final"><input name="op_exclude" type="number" min="0" defaultValue={cfg.overplay.exclude_last_rounds} className="input" /></Field>
            <Field label="Points for 1st place" help="skill-only categories"><input name="place1" type="number" step="0.01" defaultValue={cfg.placement.first} className="input" /></Field>
            <Field label="2nd place"><input name="place2" type="number" step="0.01" defaultValue={cfg.placement.second} className="input" /></Field>
            <Field label="3rd place"><input name="place3" type="number" step="0.01" defaultValue={cfg.placement.third} className="input" /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="auction_marks" value="Y" defaultChecked={cfg.auction_marks} /> Carry the auction’s fair play marks into the table</label>
          <Field label="Net average"><select name="net_average" defaultValue={cfg.net_average} className="input max-w-md"><option value="PER_MATCH">(scored − conceded) ÷ matches played</option><option value="DIFFERENCE">scored − conceded</option></select></Field>
          <div><div className="label">Tie-breaks, in order</div><div className="grid gap-2 sm:grid-cols-5">{[1, 2, 3, 4, 5].map((i) => <select key={i} name={`tb${i}`} defaultValue={cfg.tie_breaks[i - 1] ?? ''} className="input"><option value="">—</option>{TIE_BREAKS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>)}</div></div>
          <div><div className="label">Categories counted (none ticked = all)</div><div className="grid gap-1 text-sm sm:grid-cols-2">{(await sql`select cc.id, k.name from cmp_comp_category cc join cmp_category k on k.id = cc.category_id where cc.competition_id = ${c.id} order by k.name`).map((k) => <label key={k.id} className="flex items-center gap-2"><input type="checkbox" name="cat" value={String(k.id)} defaultChecked={cfg.categories.includes(String(k.id))} />{k.name}</label>)}</div></div>
          <button className="btn btn-primary">Save settings</button>
        </form>
      </div>}

      {organiser && (() => { const mr = matchRules(c.match_rules); return (
        <form action={saveMatchRules.bind(null, String(c.id))} className="card grid gap-3 sm:grid-cols-4" data-match-rules>
          <Back to={back} />
          <h2 className="h2 sm:col-span-4">Super Sub card & Review</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ss_enabled" value="Y" defaultChecked={mr.super_sub.enabled} /> Super Sub cards</label>
          <Field label="Cards per team per category"><input name="ss_per" type="number" min="0" defaultValue={mr.super_sub.per_category} className="input" /></Field>
          <p className="muted text-sm sm:col-span-2">A player changed in a bout after the competing method is chosen uses a card. The player who comes in plays the bout; the result stays with the team.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="rv_enabled" value="Y" defaultChecked={mr.review.enabled} /> Reviews</label>
          <Field label="Reviews per team per match"><input name="rv_per" type="number" min="0" defaultValue={mr.review.per_match} className="input" /></Field>
          <div className="text-sm"><div className="label">In bouts of</div>{REVIEW_PROCESSES.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" name="rv_proc" value={k} defaultChecked={mr.review.processes.includes(k)} />{l}</label>)}</div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="rv_keep" value="Y" defaultChecked={mr.review.keep_if_upheld} /> An upheld review is kept (not counted)</label>
          <div className="sm:col-span-4"><button className="btn btn-primary">Save</button></div>
        </form>); })()}

      {organiser && individuals.length > 0 && <details className="card" data-play-teams><summary className="cursor-pointer font-semibold">Players and their teams ({individuals.filter((e) => e.play_team_id).length} of {individuals.length} in a team)</summary>
        <form action={savePlayTeams.bind(null, String(c.id))} className="mt-3">
          <Back to={back} />
          <p className="muted mb-2">Set by the auction when a player is bought. Without an auction, choose the team of each player here.</p>
          <table className="tbl text-sm"><tbody>{individuals.map((e) => <tr key={e.id}><td>{e.name}</td><td className="text-slate-500">{e.category}</td>
            <td><select name={`pt_${e.id}`} defaultValue={e.play_team_id ? String(e.play_team_id) : ''} className="input"><option value="">— no team —</option>{compTeams.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}</select></td></tr>)}</tbody></table>
          <button className="btn btn-primary mt-3">Save teams</button>
        </form></details>}
    </div>
  );
}
