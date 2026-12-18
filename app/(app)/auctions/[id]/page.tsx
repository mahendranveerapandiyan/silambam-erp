import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, fmtDateTime } from '@/lib/util';
import { playerProfile } from '@/lib/playerProfile';
import { loadAuction, auctionPlayers, teamBalances, OVERBID_MODES, LEVELS, levelLabel } from '@/lib/auction';
import { PageHeader, Flash, Back, Badge, Field, Tabs, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import {
  saveAuctionRules, saveAuctionCategories, saveAuctionTeam, removeAuctionTeam, randomCoOwners, fillAuctionPool, savePool, retainPlayer,
  playerAction, assignUnsold, nextRound, closeAuctionAction, reopenAuction, addAuctionMark, deleteAuctionMark, notifyOwners, resetAuction, deleteAuction,
} from '../actions';

const STATUS_COLOR: Record<string, string> = { DRAFT: 'gray', LIVE: 'green', PAUSED: 'amber', CLOSED: 'purple' };
const P_COLOR: Record<string, string> = { POOL: 'gray', SOLD: 'green', RETAINED: 'blue', UNSOLD: 'amber', WITHDRAWN: 'red' };

export default async function Auction({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_AUCTION_PRV');
  const { id } = await params;
  const sp = await searchParams;
  const a = await loadAuction(id, u.enterpriseId);
  if (!a) notFound();
  const w = can(u, 'CD_AUCTION_PRV', 'WRITE');
  const tab = s(sp.tab) ?? 'rules';
  const cfg = a.cfg;
  const teams = await teamBalances(a);
  const players = await auctionPlayers(id);
  const cats = await sql`select cc.id, k.name, ac.comp_category_id is not null chosen, ac.base_state, ac.base_normal, ac.base_national, ac.base_international, ac.mandatory_flag,
      (select count(*) from cmp_entry e where e.comp_category_id = cc.id and e.status_code <> 'WITHDRAWN')::int entries
    from cmp_comp_category cc join cmp_category k on k.id = cc.category_id left join cmp_auction_category ac on ac.comp_category_id = cc.id and ac.auction_id = ${id}
    where cc.competition_id = ${a.competition_id} order by k.name`;
  const nCats = cats.filter((k) => k.chosen).length;
  const prevs = await sql`select id, name from cmp_auction where enterprise_id = ${u.enterpriseId} and id <> ${id} order by id desc`;
  const users = await sql`select id, display_name, username from user_account where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by display_name`;
  const allTeams = await sql`select id, name from cmp_team where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name`;
  const marks = await sql`select f.*, t.name team from cmp_fairplay f join cmp_team t on t.id = f.team_id where f.auction_id = ${id} order by f.creation_date desc`;
  const prevPlayers = a.previous_auction_id ? await sql`select p.id, p.person_id, p.guest_id, p.status_code, p.price, t.name team from cmp_auction_player p join cmp_team t on t.id = p.team_id
    where p.auction_id = ${a.previous_auction_id} and p.status_code in ('SOLD', 'RETAINED')` : [];
  const retainable = players.filter((p) => p.status_code === 'POOL' && prevPlayers.some((x) => (p.person_id && String(x.person_id) === String(p.person_id)) || (p.guest_id && String(x.guest_id) === String(p.guest_id))));
  const prevOf = (p: any) => prevPlayers.find((x) => (p.person_id && String(x.person_id) === String(p.person_id)) || (p.guest_id && String(x.guest_id) === String(p.guest_id)));
  const back = `/auctions/${id}?tab=${tab}`;
  // the pool tab shows each player's record: strongest area, last competition, last grade exam
  const profiles = new Map<string, Awaited<ReturnType<typeof playerProfile>>>();
  if (tab === 'pool') for (const p of players) profiles.set(String(p.id), await playerProfile({ personId: p.person_id ? String(p.person_id) : null, guestId: p.guest_id ? String(p.guest_id) : null }, String(a.competition_id)));
  const count = (st: string) => players.filter((p) => p.status_code === st).length;
  return (
    <div className="max-w-7xl">
      <PageHeader title={a.name} subtitle={`${a.competition_name} · auction ${fmtDate(a.auction_date) || 'date to be set'} · round ${a.round_no}`}
        actions={<><Badge color={STATUS_COLOR[a.status_code]}>{a.status_code}</Badge><Link className="btn btn-primary" href={`/auction-live/${id}`} data-live-link>Open live auction</Link><Link className="btn" href="/auctions">All auctions</Link></>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-3 sm:grid-cols-5">
        {[['In the pool', count('POOL')], ['Sold', count('SOLD')], ['Retained', count('RETAINED')], ['Unsold', count('UNSOLD')], ['Withdrawn', count('WITHDRAWN')]].map(([l, v]) => <div key={l} className="card py-3"><div className="text-xs uppercase text-slate-500">{l}</div><div className="text-2xl font-bold">{v}</div></div>)}
      </div>
      {w && <div className="mb-4 flex flex-wrap gap-2">
        {count('UNSOLD') > 0 && a.status_code !== 'CLOSED' && <form action={nextRound.bind(null, id)}><Back to={back} /><ConfirmButton className="btn" message={`Bring the ${count('UNSOLD')} unsold player(s) back for round ${a.round_no + 1}?`}>Bring back unsold (round {a.round_no + 1})</ConfirmButton></form>}
        {a.status_code !== 'CLOSED' && a.status_code !== 'DRAFT' && <form action={closeAuctionAction.bind(null, id)}><Back to={back} /><ConfirmButton className="btn btn-primary" message="Close the auction? Teams without a player in a mandatory category get the fair play mark.">Close auction</ConfirmButton></form>}
        {a.status_code === 'CLOSED' && <form action={reopenAuction.bind(null, id)}><Back to={back} /><ConfirmButton className="btn" message="Reopen the auction?">Reopen</ConfirmButton></form>}
      </div>}
      <Tabs tabs={[['rules', 'Rules & Categories'], ['teams', `Teams & Owners (${teams.length})`], ['pool', `Player Pool (${players.length})`], ['squads', 'Squads & Credits'], ['marks', `Fair Play Marks (${marks.length})`]]} active={tab} base={`/auctions/${id}`} />

      {tab === 'rules' && <div className="grid gap-4 lg:grid-cols-2">
        <form action={saveAuctionRules.bind(null, id)} className="card space-y-3" data-rules>
          <Back to={back} />
          <h2 className="h2">Auction rules</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><input name="name" defaultValue={a.name} className="input" /></Field>
            <Field label="Auction date"><input type="date" name="auction_date" defaultValue={a.auction_date ?? ''} className="input" /></Field>
            <Field label="Team credit"><select name="credit_mode" defaultValue={cfg.fixed_total !== null ? 'FIXED' : 'CAT'} className="input"><option value="CAT">Credit per category × categories</option><option value="FIXED">A fixed total</option></select></Field>
            <Field label="Credit per category" help={`× ${nCats} categories = ${cfg.credit_per_category * nCats}`}><input name="credit_per_category" type="number" min="0" defaultValue={cfg.credit_per_category} className="input" /></Field>
            <Field label="Fixed total" help="used when the team credit is a fixed total"><input name="fixed_total" type="number" min="0" defaultValue={cfg.fixed_total ?? ''} className="input" /></Field>
            <Field label="Minimum bid increment"><input name="min_increment" type="number" min="1" defaultValue={cfg.min_increment} className="input" /></Field>
            <Field label="Squad limit per team" help="empty = no limit"><input name="squad_max" type="number" min="1" defaultValue={cfg.squad_max ?? ''} className="input" /></Field>
            <Field label="Order of players"><select name="order" defaultValue={cfg.order} className="input"><option value="CATEGORY">Category by category</option><option value="RANDOM">Random</option><option value="LIST">As numbered in the pool</option></select></Field>
            <Field label="Retain per team (from the previous season)"><input name="max_retain" type="number" min="0" defaultValue={cfg.max_retain} className="input" /></Field>
            <Field label="Previous season"><select name="previous_auction_id" defaultValue={a.previous_auction_id ? String(a.previous_auction_id) : ''} className="input"><option value="">— none —</option>{prevs.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}</select></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="retain_one_season" value="Y" defaultChecked={cfg.retain_one_season} /> A player can be retained for one season only (then back to the auction)</label>
          </div>
          <h3 className="font-semibold">Penalties (fair play marks)</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bid over the available credit"><select name="overbid_mode" defaultValue={cfg.overbid.mode} className="input">{OVERBID_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Mark for an over-credit bid"><input name="overbid_mark" type="number" step="0.01" max="0" defaultValue={cfg.overbid.mark} className="input" /></Field>
            <Field label="Mark when a mandatory category has no player"><input name="mandatory_mark" type="number" step="0.01" max="0" defaultValue={cfg.mandatory.mark} className="input" /></Field>
            <Field label="Mandatory mark is given"><select name="mandatory_per" defaultValue={cfg.mandatory.per} className="input"><option value="TEAM">Once per team</option><option value="CATEGORY">For each missing category</option></select></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="bid_by_owners" value="Y" defaultChecked={cfg.bid_by_owners} /> Owners / co-owners bid from their own login (the auctioneer can always bid for any team)</label>
          {w && <button className="btn btn-primary">Save rules</button>}
        </form>
        <form action={saveAuctionCategories.bind(null, id)} className="card" data-categories>
          <Back to={back} />
          <h2 className="h2">Categories & base credit</h2>
          <p className="muted mb-2">The players of the ticked categories go into the pool. Base credit depends on whether the player has played a state match.</p>
          <table className="tbl text-sm"><thead><tr><th /><th>Category</th><th>Entries</th><th>Base – normal</th><th>State player</th><th>National player</th><th>International player</th><th>Mandatory</th></tr></thead>
            <tbody>{cats.map((k) => <tr key={k.id} data-cat={k.name}><td><input type="checkbox" name="cat" value={String(k.id)} defaultChecked={k.chosen} /></td><td className="font-medium">{k.name}</td><td>{k.entries}</td>
              <td><input name={`bn_${k.id}`} type="number" min="0" defaultValue={k.base_normal ?? 200} className="input w-20" /></td><td><input name={`bs_${k.id}`} type="number" min="0" defaultValue={k.base_state ?? 300} className="input w-20" /></td>
              <td><input name={`bnat_${k.id}`} type="number" min="0" defaultValue={k.base_national ?? 400} className="input w-20" /></td><td><input name={`bint_${k.id}`} type="number" min="0" defaultValue={k.base_international ?? 500} className="input w-20" /></td>
              <td><input type="checkbox" name={`m_${k.id}`} value="Y" defaultChecked={k.chosen ? k.mandatory_flag === 'Y' : true} /></td></tr>)}</tbody></table>
          {w && <button className="btn btn-primary mt-3">Save categories</button>}
        </form>
      </div>}

      {tab === 'rules' && w && <div className="mt-4 grid gap-4 lg:grid-cols-2" data-danger>
        <form action={resetAuction.bind(null, id)} className="card space-y-2 border-amber-300" data-reset>
          <Back to={back} />
          <h2 className="h2">Reset auction</h2>
          <p className="text-sm">Back to draft: all bids, sales and retentions are undone (credits restored), the auction’s fair play marks are removed and players no longer play for a team.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="keep_pool" value="Y" defaultChecked /> Keep the player pool (levels and base credits)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="withdraw_entries" value="Y" /> Also withdraw the category entries the teams made on their squad pages (not yet played)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="keep_ack" value="Y" defaultChecked /> Keep the owners’ acceptance of the rules</label>
          <ConfirmButton className="btn" message="Reset this auction? Bids, sales and retentions are undone – this cannot be reversed.">Reset auction</ConfirmButton>
        </form>
        <form action={deleteAuction.bind(null, id)} className="card space-y-2 border-red-300" data-delete>
          <Back to={back} />
          <h2 className="h2 text-red-700">Delete auction</h2>
          <p className="text-sm">Removes the auction with its pool, bids, owners and fair play marks. Players no longer play for a team. The competition and its entries stay.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="withdraw_entries" value="Y" /> Also withdraw the category entries the teams made (not yet played)</label>
          <Field label={`Type the auction name to confirm: ${a.name}`}><input name="confirm_name" required className="input" autoComplete="off" /></Field>
          <ConfirmButton className="btn btn-danger" message={`Delete ${a.name}? This cannot be undone.`}>Delete auction</ConfirmButton>
        </form>
      </div>}

      {tab === 'teams' && <div className="space-y-4">
        <div className="card overflow-x-auto">
          <table className="tbl text-sm"><thead><tr><th>Team</th><th>Owner</th><th>Co-owner</th><th>Credit</th><th>Accepted rules</th><th /></tr></thead>
            <tbody>{teams.map((t) => <tr key={t.team_id} data-team={t.name}><td className="font-medium"><span className="flex items-center gap-2">{t.has_logo && <img src={`/api/team-logo/${t.team_id}`} alt="" className="h-7 w-7 rounded object-contain" />}{t.name}</span></td>
              <td>{t.owner_name ?? '—'}{t.owner_user_id ? '' : <div className="text-xs text-amber-700">no login – cannot bid</div>}</td><td>{t.co_owner_name ?? '—'}</td>
              <td>{t.total}{t.credit_override !== null && <div className="text-xs text-slate-500">set for this team</div>}</td><td className="text-xs">{t.acknowledged_at ? `${fmtDateTime(t.acknowledged_at)} · ${t.acknowledged_by}` : '—'}</td>
              <td>{w && <form action={removeAuctionTeam.bind(null, id, t.team_id)}><Back to={back} /><ConfirmButton className="btn btn-sm" message={`Take ${t.name} out of the auction?`}>Remove</ConfirmButton></form>}</td></tr>)}</tbody></table>
          {!teams.length && <Empty>No teams yet.</Empty>}
        </div>
        {w && <div className="grid gap-4 lg:grid-cols-2">
          <form action={saveAuctionTeam.bind(null, id)} className="card grid gap-3 sm:grid-cols-2" data-team-form>
            <Back to={back} />
            <h2 className="h2 sm:col-span-2">Add / change a team</h2>
            <Field label="Team *"><select name="team_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{allTeams.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}</select></Field>
            <Field label="Credit for this team" help="empty = the auction credit"><input name="credit_override" type="number" min="0" className="input" /></Field>
            <Field label="Owner login"><select name="owner_user_id" className="input"><option value="">— none —</option>{users.map((x) => <option key={x.id} value={String(x.id)}>{x.display_name} ({x.username})</option>)}</select></Field>
            <Field label="Owner name" help="if not the login's name"><input name="owner_name" className="input" /></Field>
            <Field label="Co-owner login"><select name="co_owner_user_id" className="input"><option value="">— none —</option>{users.map((x) => <option key={x.id} value={String(x.id)}>{x.display_name} ({x.username})</option>)}</select></Field>
            <Field label="Co-owner name"><input name="co_owner_name" className="input" /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="allow_repeat" value="Y" /> Allow the same co-owner as last season</label>
            <div className="sm:col-span-2"><button className="btn btn-primary">Save team</button></div>
          </form>
          <div className="space-y-4">
            <form action={randomCoOwners.bind(null, id)} className="card" data-random-coowners>
              <Back to={back} />
              <h2 className="h2">Random co-owners</h2>
              <p className="muted mb-2">Tick the approved co-owners; each team gets one at random, never the one it had last season.</p>
              <div className="mb-3 grid max-h-48 grid-cols-2 gap-1 overflow-auto text-sm">{users.map((x) => <label key={x.id} className="flex items-center gap-2"><input type="checkbox" name="pool" value={String(x.id)} />{x.display_name}</label>)}</div>
              <ConfirmButton className="btn" message="Replace the co-owners of all teams at random?">Assign at random</ConfirmButton>
            </form>
            <form action={notifyOwners.bind(null, id)} className="card"><Back to={back} />
              <h2 className="h2">Share the player list</h2><p className="muted mb-2">Sends a notification to every owner and co-owner with a link to the auction board (players, credit, rules).</p>
              <button className="btn">Notify owners</button></form>
          </div>
        </div>}
      </div>}

      {tab === 'pool' && <div className="space-y-4">
        {w && <div className="flex flex-wrap gap-2">
          <form action={fillAuctionPool.bind(null, id)}><Back to={back} /><button className="btn btn-primary" data-fill-pool>Add registered players to the pool</button></form>
          <Link className="btn" href={`/auctions/${id}/register`}>Register players (students)</Link>
        </div>}
        {w && a.previous_auction_id && a.status_code === 'DRAFT' && (
          <form action={retainPlayer.bind(null, id)} className="card flex flex-wrap items-end gap-3" data-retain>
            <Back to={back} />
            <Field label={`Retain a player (max ${cfg.max_retain} per team, at last season's price)`}><select name="player_id" required className="input min-w-72" defaultValue=""><option value="" disabled>Choose…</option>
              {retainable.map((p) => { const x = prevOf(p); return <option key={p.id} value={String(p.id)}>{p.name} – {x?.team} for {Number(x?.price)}{x?.status_code === 'RETAINED' ? ' (retained last season)' : ''}</option>; })}</select></Field>
            <button className="btn">Retain</button>
          </form>
        )}
        <form action={savePool.bind(null, id)} className="card overflow-x-auto" data-pool>
          <Back to={back} />
          {players.length ? <table className="tbl text-sm"><thead><tr><th>#</th><th>Player</th><th>Record</th><th>Can play</th><th>Level</th><th>Base credit</th><th>Status</th><th>Team / price</th><th /></tr></thead>
            <tbody>{players.map((p) => { const open = ['POOL', 'UNSOLD'].includes(p.status_code); return (
              <tr key={p.id} data-player={p.name}><td>{open ? <input name={`order_${p.id}`} type="number" defaultValue={p.order_no ?? ''} className="input w-16" /> : p.order_no}</td>
                <td className="font-medium">{p.name}<div className="text-xs text-slate-500">{p.number}{p.guest ? ` · guest${p.school_name ? ` – ${p.school_name}` : ''}` : ''}</div></td>
                <td className="max-w-xs text-xs" data-record>{(() => { const pr = profiles.get(String(p.id)); if (!pr) return null; const lc = pr.competitions[0]; return <>
                  <div><b>Strong:</b> {pr.strongest.summary}</div>
                  <div><b>Last comp:</b> {lc ? `${lc.place ? `#${lc.place} ` : ''}${lc.name} – ${lc.category}${lc.won + lc.lost ? ` (W${lc.won}/L${lc.lost})` : ''}` : '—'}</div>
                  <div><b>Grade exam:</b> {pr.exam ? `${pr.exam.grade ?? ''} ${pr.exam.result === 'PASS' ? 'passed' : 'failed'}${pr.exam.percentage !== null ? ` ${pr.exam.percentage}%` : ''} (${pr.exam.name})` : '—'}</div></>; })()}</td><td className="text-xs">{p.eligible_names || p.category_name}<div className="text-slate-400">base from {p.category_name}</div></td>
                <td>{open ? <select name={`level_${p.id}`} defaultValue={p.level_code} className="input w-40">{LEVELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select> : levelLabel(p.level_code)}</td>
                <td>{open ? <input name={`base_${p.id}`} type="number" min="0" defaultValue={Number(p.base_credit)} className="input w-24" /> : Number(p.base_credit)}</td>
                <td><Badge color={P_COLOR[p.status_code]}>{p.status_code}</Badge>{p.round_no > 1 && <span className="ml-1 text-xs">round {p.round_no}</span>}</td>
                <td>{p.team_name ? `${p.team_name} · ${Number(p.price)}` : '—'}{p.note && <div className="text-xs text-slate-500">{p.note}</div>}</td>
                <td>{w && p.status_code === 'RETAINED' && <button formAction={playerAction.bind(null, id, String(p.id), 'RETURN')} className="btn btn-sm">Undo retention</button>}
                  {w && ['UNSOLD', 'WITHDRAWN'].includes(p.status_code) && <button formAction={playerAction.bind(null, id, String(p.id), 'REPOOL')} className="btn btn-sm">Back to pool</button>}</td></tr>); })}</tbody></table>
            : <Empty>The pool is empty – add the registered players.</Empty>}
          {w && players.length > 0 && <p className="mt-3 flex items-center gap-3"><button className="btn btn-primary">Save pool</button><span className="muted">Changing the level sets the base credit; you can also type a base credit.</span></p>}
        </form>
      </div>}

      {tab === 'squads' && <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{teams.map((t) => {
          const squad = players.filter((p) => String(p.team_id ?? '') === t.team_id && ['SOLD', 'RETAINED'].includes(p.status_code));
          return (
            <div key={t.team_id} className={`card ${t.available < 0 ? 'ring-2 ring-red-400' : ''}`} data-squad={t.name}>
              <div className="mb-2 flex items-center gap-2"><Link className="btn btn-sm order-last ml-auto" href={`/auction-live/${id}/squad?team=${t.team_id}`}>Enter in categories</Link>{t.has_logo && <img src={`/api/team-logo/${t.team_id}`} alt="" className="h-9 w-9 rounded object-contain" />}<h2 className="h2 mb-0">{t.name}</h2></div>
              <div className="mb-2 text-sm">Credit <b>{t.total}</b> · spent <b>{t.spent}</b> · left <b className={t.available < 0 ? 'text-red-700' : 'text-green-700'}>{t.available}</b> · {t.squad} player(s){t.marks ? <> · fair play <b className="text-red-700">{t.marks}</b></> : null}</div>
              {t.available < 0 && <p className="mb-2 rounded bg-red-50 p-2 text-sm text-red-800">Over the credit by {-t.available}: return one or more players worth at least that (the fair play mark stays).</p>}
              {t.missing.length > 0 && <p className="mb-2 text-xs text-amber-700">No player yet in: {t.missing.join(', ')}</p>}
              <table className="tbl text-sm"><tbody>{squad.map((p) => <tr key={p.id}><td>{p.name}<div className="text-xs text-slate-500">can play {p.eligible_names || p.category_name}{p.status_code === 'RETAINED' ? ' · retained' : ''}</div></td><td>{Number(p.price)}</td>
                <td>{w && <form action={playerAction.bind(null, id, String(p.id), 'RETURN')}><Back to={back} /><ConfirmButton className="btn btn-sm" message={`Return ${p.name}? ${Number(p.price)} credits go back to ${t.name}.`}>Return</ConfirmButton></form>}</td>
                <td>{w && <form action={playerAction.bind(null, id, String(p.id), 'WITHDRAW')}><Back to={back} /><ConfirmButton className="btn btn-sm" message={`${p.name} withdraws from the tournament?`}>Withdrew</ConfirmButton></form>}</td></tr>)}</tbody></table>
            </div>);
        })}</div>
        {w && <form action={assignUnsold.bind(null, id)} className="card grid gap-3 sm:grid-cols-5" data-assign>
          <Back to={back} />
          <h2 className="h2 sm:col-span-5">Replacement / pick from the unsold players</h2>
          <Field label="Player" className="sm:col-span-2"><select name="player_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{players.filter((p) => ['UNSOLD', 'POOL'].includes(p.status_code)).map((p) => <option key={p.id} value={String(p.id)}>{p.name} – {p.category_name} (base {Number(p.base_credit)}, {p.status_code.toLowerCase()})</option>)}</select></Field>
          <Field label="Team"><select name="team_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{teams.map((t) => <option key={t.team_id} value={t.team_id}>{t.name} ({t.available} left)</option>)}</select></Field>
          <Field label="Price" help="empty = base credit"><input name="price" type="number" min="0" className="input" /></Field>
          <Field label="Note"><input name="note" className="input" placeholder="Replacement for …" /></Field>
          <div className="sm:col-span-5"><button className="btn">Give to the team</button></div>
        </form>}
      </div>}

      {tab === 'marks' && <div className="space-y-4">
        {w && <form action={addAuctionMark.bind(null, id)} className="card grid gap-3 sm:grid-cols-4" data-mark-form>
          <Back to={back} />
          <Field label="Team *"><select name="team_id" required className="input" defaultValue=""><option value="" disabled>Choose…</option>{teams.map((t) => <option key={t.team_id} value={t.team_id}>{t.name}</option>)}</select></Field>
          <Field label="Points *" help="negative for a penalty"><input name="points" type="number" step="0.01" defaultValue="-1" required className="input" /></Field>
          <Field label="Reason *" className="sm:col-span-2"><input name="reason" required className="input" placeholder="e.g. Misconduct during the auction" /></Field>
          <div className="sm:col-span-4"><button className="btn btn-primary">Record mark</button></div>
        </form>}
        <div className="card">{marks.length ? <table className="tbl text-sm"><thead><tr><th>Team</th><th>Points</th><th>Reason</th><th>Type</th><th>When</th><th /></tr></thead>
          <tbody>{marks.map((m) => <tr key={m.id}><td className="font-medium">{m.team}</td><td className={Number(m.points) < 0 ? 'text-red-700' : 'text-green-700'}>{Number(m.points)}</td><td>{m.reason}</td>
            <td className="text-xs">{({ AUCTION_OVERBID: 'Over-credit bid', AUCTION_MANDATORY: 'Mandatory category', AUCTION_CONDUCT: 'Conduct' } as Record<string, string>)[m.source_code] ?? m.source_code}</td><td className="text-xs">{fmtDateTime(m.creation_date)} · {m.created_by}</td>
            <td>{w && <form action={deleteAuctionMark.bind(null, id, String(m.id))}><Back to={back} /><ConfirmButton className="btn btn-sm" message="Remove this mark?">Remove</ConfirmButton></form>}</td></tr>)}</tbody></table>
          : <Empty>No fair play marks from the auction.</Empty>}
          <p className="muted mt-2">These marks are carried into the competition’s Points Table (Fair Play).</p></div>
      </div>}
    </div>
  );
}
