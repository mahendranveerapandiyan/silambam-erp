import 'server-only';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import { can } from './auth';
import { loadCompetition, compCategories, eligible, ruleNamer } from './cmpCompetition';
import { studentFacts, type Rule } from './tournament';
import { guestEligible } from './cmpGuests';
import { playerProfile } from './playerProfile';

/** A player's level: the base credit of their category depends on it. */
export const LEVELS: [string, string][] = [['NONE', 'Normal'], ['STATE', 'State player'], ['NATIONAL', 'National player'], ['INTERNATIONAL', 'International player']];
export const levelLabel = (c: string | null | undefined) => LEVELS.find(([k]) => k === c)?.[1] ?? 'Normal';
/** Base credit of a level in an auction category (a missing higher level falls back to the one below). */
export function baseFor(ac: Record<string, any>, level: string) {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const normal = n(ac.base_normal) ?? 0, state = n(ac.base_state) ?? normal, national = n(ac.base_national) ?? state, intl = n(ac.base_international) ?? national;
  return level === 'INTERNATIONAL' ? intl : level === 'NATIONAL' ? national : level === 'STATE' ? state : normal;
}

/**
 * The categories of the competition each student / guest is eligible for (the team that owns a player may enter
 * them in any of these – in a team category, as a member of the team's entry).
 */
export async function eligibilityOf(enterpriseId: string, competitionId: string) {
  const c = await loadCompetition(competitionId, enterpriseId);
  if (!c) throw new Error('Competition not found');
  // individual and team categories (in a team category the rules apply to every member)
  const cats = await compCategories(c);
  const rules = await sql`select r.field_code, r.operator, r.value, cc.id cc_id from cmp_category_rule r join cmp_comp_category cc on cc.category_id = r.category_id where cc.competition_id = ${competitionId}`;
  const rulesOf = (k: any) => rules.filter((r) => String(r.cc_id) === String(k.id)) as unknown as Rule[];
  const describe = await ruleNamer(enterpriseId);
  const facts = new Map((await studentFacts(enterpriseId, c.start_date)).map((s) => [String(s.row.person_id), s]));
  return {
    c, cats,
    student: (pid: string) => { const s = facts.get(String(pid)); return s ? cats.map((k) => ({ k, e: eligible(rulesOf(k), s.facts, describe) })) : []; },
    guest: (g: Record<string, any>) => cats.map((k) => ({ k, e: guestEligible(rulesOf(k), g, c.start_date, describe) })),
  };
}

/*
 * Player auction of a competition: team owners bid for the registered players.
 *  - credit per team = credit per category × number of auction categories (or a fixed total / a team override)
 *  - base credit per category, higher for players who played a state match
 *  - retention of up to N players from the previous auction at their last price (one season only)
 *  - bids rise by the minimum increment; a bid over the team's available credit is refused and / or
 *    gives a fair play mark (configurable); a sale over the credit must be put right by returning players
 *  - every team must buy at least one player of each mandatory category, else a fair play mark at closing
 *  - unsold players can be brought back in a later round; a withdrawn player can be replaced from the unsold pool
 * Sold / retained players play for the team: their competition entries get play_team_id, used by the points table.
 */

export type OverbidMode = 'REJECT_AND_MARK' | 'REJECT' | 'ALLOW_AND_MARK';
export type AuctionConfig = {
  credit_per_category: number;
  fixed_total: number | null;
  min_increment: number;
  max_retain: number;
  retain_one_season: boolean;
  squad_max: number | null;
  overbid: { mode: OverbidMode; mark: number };
  mandatory: { mark: number; per: 'TEAM' | 'CATEGORY' };
  order: 'CATEGORY' | 'RANDOM' | 'LIST';
  bid_by_owners: boolean;
};

export const DEFAULT_AUCTION: AuctionConfig = {
  credit_per_category: 1875, fixed_total: null, min_increment: 20, max_retain: 2, retain_one_season: true, squad_max: null,
  overbid: { mode: 'REJECT_AND_MARK', mark: -1 }, mandatory: { mark: -1, per: 'TEAM' }, order: 'CATEGORY', bid_by_owners: true,
};

const num = (v: unknown, d: number) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

export function auctionConfig(raw: any): AuctionConfig {
  const r = raw ?? {};
  const d = DEFAULT_AUCTION;
  return {
    credit_per_category: Math.max(0, num(r.credit_per_category, d.credit_per_category)),
    fixed_total: numOrNull(r.fixed_total),
    min_increment: Math.max(1, num(r.min_increment, d.min_increment)),
    max_retain: Math.max(0, Math.floor(num(r.max_retain, d.max_retain))),
    retain_one_season: r.retain_one_season === undefined ? d.retain_one_season : !!r.retain_one_season,
    squad_max: numOrNull(r.squad_max),
    overbid: { mode: (['REJECT_AND_MARK', 'REJECT', 'ALLOW_AND_MARK'] as const).includes(r.overbid?.mode) ? r.overbid.mode : d.overbid.mode, mark: num(r.overbid?.mark, d.overbid.mark) },
    mandatory: { mark: num(r.mandatory?.mark, d.mandatory.mark), per: r.mandatory?.per === 'CATEGORY' ? 'CATEGORY' : 'TEAM' },
    order: (['CATEGORY', 'RANDOM', 'LIST'] as const).includes(r.order) ? r.order : d.order,
    bid_by_owners: r.bid_by_owners === undefined ? d.bid_by_owners : !!r.bid_by_owners,
  };
}

export const OVERBID_MODES: [OverbidMode, string][] = [
  ['REJECT_AND_MARK', 'Refuse the bid and give the fair play mark'],
  ['REJECT', 'Refuse the bid (no mark)'],
  ['ALLOW_AND_MARK', 'Accept it with the mark – the team must return players worth at least the price'],
];

export async function loadAuction(id: string, enterpriseId: string) {
  const [a] = await sql`select a.*, c.name competition_name, c.id competition_id, c.start_date from cmp_auction a join cmp_competition c on c.id = a.competition_id
    where a.id = ${id} and a.enterprise_id = ${enterpriseId}`;
  return a ? (Object.assign({}, a, { cfg: auctionConfig(a.config) }) as Record<string, any> & { cfg: AuctionConfig }) : null;
}

/** Who may see the auction: auctioneers (CD_AUCTION_PRV) and the owners / co-owners of its teams. */
export async function auctionRole(u: SessionUser, auctionId: string) {
  const auctioneer = can(u, 'CD_AUCTION_PRV', 'WRITE');
  const teams = (await sql`select team_id from cmp_auction_team where auction_id = ${auctionId} and (owner_user_id = ${u.id} or co_owner_user_id = ${u.id})`).map((r) => String(r.team_id));
  return { auctioneer, viewer: auctioneer || can(u, 'CD_AUCTION_PRV', 'READ') || teams.length > 0, teams };
}

const playerName = sql`coalesce(g.full_name, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = p.person_id order by effective_start_date desc limit 1))`;

export async function auctionPlayers(auctionId: string) {
  return sql`select p.*, ${playerName} name, k.name category_name, cc.category_id, t.name team_name,
      (select string_agg(k2.name, ', ' order by k2.name) from cmp_comp_category c2 join cmp_category k2 on k2.id = c2.category_id where c2.id = any(p.eligible_categories)) eligible_names,
      coalesce(a.assignment_number, g.guest_number) number, sc.name school_name, p.guest_id is not null guest,
      (p.person_id is not null and exists (select 1 from person_photo ph where ph.person_id = p.person_id)) or coalesce(g.photo_data is not null, false) has_photo,
      (select max(amount) from cmp_auction_bid b where b.player_id = p.id and b.round_no = p.round_no and b.valid_flag = 'Y') top_bid
    from cmp_auction_player p join cmp_comp_category cc on cc.id = p.comp_category_id join cmp_category k on k.id = cc.category_id
    left join assignment a on a.person_id = p.person_id and a.assignment_type = 'STUDENT'
    left join cmp_guest g on g.id = p.guest_id left join cmp_school sc on sc.id = g.school_id
    left join cmp_team t on t.id = p.team_id
    where p.auction_id = ${auctionId} order by p.order_no nulls last, k.name, name`;
}

/** Credit, spend and squad of each team. */
export async function teamBalances(auction: any) {
  const cfg: AuctionConfig = auction.cfg;
  const [{ n }] = await sql`select count(*)::int n from cmp_auction_category where auction_id = ${auction.id}`;
  const base = cfg.fixed_total ?? cfg.credit_per_category * n;
  const rows = await sql`select at.*, t.name, t.colour, t.logo_data is not null has_logo,
      coalesce((select sum(price) from cmp_auction_player p where p.auction_id = at.auction_id and p.team_id = at.team_id and p.status_code in ('SOLD', 'RETAINED')), 0) spent,
      (select count(*) from cmp_auction_player p where p.auction_id = at.auction_id and p.team_id = at.team_id and p.status_code in ('SOLD', 'RETAINED'))::int squad,
      (select count(*) from cmp_auction_player p where p.auction_id = at.auction_id and p.team_id = at.team_id and p.status_code = 'RETAINED')::int retained,
      (select coalesce(sum(points), 0) from cmp_fairplay f where f.auction_id = at.auction_id and f.team_id = at.team_id) marks,
      (select coalesce(json_agg(k.name order by k.name), '[]') from cmp_auction_category ac join cmp_comp_category cc on cc.id = ac.comp_category_id join cmp_category k on k.id = cc.category_id
        where ac.auction_id = at.auction_id and ac.mandatory_flag = 'Y'
          and not exists (select 1 from cmp_auction_player p where p.auction_id = at.auction_id and p.team_id = at.team_id and p.status_code in ('SOLD', 'RETAINED')
            and (p.comp_category_id = ac.comp_category_id or ac.comp_category_id = any(p.eligible_categories)))) missing
    from cmp_auction_team at join cmp_team t on t.id = at.team_id where at.auction_id = ${auction.id} order by t.name`;
  return rows.map((r) => {
    const total = r.credit_override !== null && r.credit_override !== undefined ? Number(r.credit_override) : base;
    return Object.assign({}, r, { team_id: String(r.team_id), total, spent: Number(r.spent), available: total - Number(r.spent), marks: Number(r.marks), missing: r.missing as string[] }) as Record<string, any> & { team_id: string; total: number; spent: number; available: number; marks: number; missing: string[] };
  });
}

/** The players of a sale / retention play for the team in the competition (their entries); a return clears it. */
export async function syncPlayTeam(tx: Tx | typeof sql, auction: any, playerId: string) {
  const [p] = await tx`select * from cmp_auction_player where id = ${playerId}`;
  if (!p) return;
  const team = ['SOLD', 'RETAINED'].includes(p.status_code) ? p.team_id : null;
  await tx`update cmp_entry e set play_team_id = ${team} from cmp_comp_category cc
    where cc.id = e.comp_category_id and cc.competition_id = ${auction.competition_id}
      and ((${p.person_id}::bigint is not null and e.person_id = ${p.person_id}) or (${p.guest_id}::bigint is not null and e.guest_id = ${p.guest_id}))`;
}

const bump = (tx: Tx | typeof sql, id: string) => tx`update cmp_auction set change_seq = change_seq + 1, last_update_date = now() where id = ${id}`;

async function mark(tx: Tx | typeof sql, auction: any, teamId: string, points: number, reason: string, source: string, by: string, playerId: string | null = null) {
  if (!points) return;
  await tx`insert into cmp_fairplay ${tx({ competition_id: auction.competition_id, team_id: teamId, points, reason, source_code: source, auction_id: auction.id, player_id: playerId, created_by: by })}`;
}

/** Fill the pool from the registered entrants (students and guests) of the auction categories – one row per player. */
export async function fillPool(auction: any, by: string) {
  const cats = await sql`select * from cmp_auction_category where auction_id = ${auction.id}`;
  const ccIds = cats.map((k) => String(k.comp_category_id));
  let added = 0;
  if (ccIds.length) {
    const ents = await sql`select e.person_id, e.guest_id, array_agg(distinct e.comp_category_id) ccs, min(e.registered_at) at from cmp_entry e
      where e.comp_category_id in ${sql(ccIds)} and e.status_code <> 'WITHDRAWN' and (e.person_id is not null or e.guest_id is not null)
      group by e.person_id, e.guest_id order by at`;
    for (const e of ents) {
      const ccs = (e.ccs as (string | number)[]).map(String);
      const k = cats.find((x) => String(x.comp_category_id) === ccs[0])!;
      const r = await sql`insert into cmp_auction_player ${sql({ auction_id: auction.id, person_id: e.person_id, guest_id: e.guest_id, comp_category_id: k.comp_category_id, base_credit: baseFor(k, 'NONE'), eligible_categories: ccs as any })}
        on conflict do nothing returning id`;
      added += r.length;
      if (!r.length) await sql`update cmp_auction_player set eligible_categories = (select array_agg(distinct x) from unnest(eligible_categories || ${ccs}::bigint[]) x)
        where auction_id = ${auction.id} and ((${e.person_id}::bigint is not null and person_id = ${e.person_id}) or (${e.guest_id}::bigint is not null and guest_id = ${e.guest_id}))`;
    }
  }
  // order: category by category (or random); keeps the order already given
  const ps = await sql`select p.id from cmp_auction_player p join cmp_comp_category cc on cc.id = p.comp_category_id join cmp_category k on k.id = cc.category_id
    where p.auction_id = ${auction.id} order by p.order_no nulls last, ${auction.cfg.order === 'RANDOM' ? sql`random()` : sql`k.name, p.id`}`;
  for (const [i, p] of ps.entries()) await sql`update cmp_auction_player set order_no = ${i + 1} where id = ${p.id}`;
  await bump(sql, auction.id);
  void by;
  return added;
}

export type LiveAction = { kind: 'BID'; teamId: string; amount?: number } | { kind: 'NEXT'; playerId?: string } | { kind: 'SELL' } | { kind: 'UNSOLD' } | { kind: 'UNDO' } | { kind: 'START' } | { kind: 'PAUSE' };

/** A step of the live auction (by the auctioneer, or a bid by an owner). Returns a message; throws on a refused step. */
export async function liveStep(u: SessionUser, auctionId: string, step: LiveAction): Promise<string> {
  const role = await auctionRole(u, auctionId);
  const a0 = await loadAuction(auctionId, u.enterpriseId);
  if (!a0) throw new Error('Auction not found');
  if (step.kind !== 'BID' && !role.auctioneer) throw new Error('Only the auctioneer can do this');
  if (step.kind === 'BID' && !role.auctioneer && !(a0.cfg.bid_by_owners && role.teams.includes(String(step.teamId)))) throw new Error('You can bid only for your own team');
  let msg = '';
  await sql.begin(async (tx) => {
    const [a] = await tx`select * from cmp_auction where id = ${auctionId} for update`;
    const auction = { ...a, cfg: auctionConfig(a.config) };
    const cfg = auction.cfg;
    if (step.kind === 'START') {
      if (a.status_code === 'CLOSED') throw new Error('The auction is closed');
      const [{ n }] = await tx`select count(*)::int n from cmp_auction_team where auction_id = ${auctionId}`;
      if (!n) throw new Error('Add the teams first');
      await tx`update cmp_auction set status_code = 'LIVE' where id = ${auctionId}`;
      msg = 'The auction is live';
    } else if (step.kind === 'PAUSE') {
      await tx`update cmp_auction set status_code = 'PAUSED' where id = ${auctionId} and status_code = 'LIVE'`;
      msg = 'Paused';
    } else {
      if (a.status_code !== 'LIVE') throw new Error(a.status_code === 'CLOSED' ? 'The auction is closed' : 'The auction is not live – start it first');
      if (step.kind === 'NEXT') {
        if (a.current_player_id) {
          const [top] = await tx`select 1 from cmp_auction_bid where player_id = ${a.current_player_id} and round_no = (select round_no from cmp_auction_player where id = ${a.current_player_id}) and valid_flag = 'Y' limit 1`;
          if (top) throw new Error('The current player has bids – sell the player or mark unsold first');
          await tx`update cmp_auction_player set status_code = 'POOL' where id = ${a.current_player_id} and status_code = 'POOL'`;
        }
        const [p] = step.playerId
          ? await tx`select id from cmp_auction_player where id = ${step.playerId} and auction_id = ${auctionId} and status_code = 'POOL'`
          : await tx`select id from cmp_auction_player where auction_id = ${auctionId} and status_code = 'POOL' and id <> ${a.current_player_id ?? 0} order by round_no, order_no nulls last, id limit 1`;
        if (!p) throw new Error(step.playerId ? 'That player is not in the pool' : 'No players left in the pool – bring back the unsold players for another round, or close the auction');
        await tx`update cmp_auction set current_player_id = ${p.id} where id = ${auctionId}`;
        msg = 'Next player';
      } else {
        if (!a.current_player_id) throw new Error('No player is up – choose the next player');
        const [p] = await tx`select p.*, ${playerName} name from cmp_auction_player p left join cmp_guest g on g.id = p.guest_id where p.id = ${a.current_player_id}`;
        const bids = await tx`select * from cmp_auction_bid where player_id = ${p.id} and round_no = ${p.round_no} and valid_flag = 'Y' order by amount desc, id desc`;
        const top = bids[0];
        if (step.kind === 'BID') {
          const bal = (await teamBalances(auction)).find((t) => t.team_id === String(step.teamId));
          if (!bal) throw new Error('That team is not in this auction');
          if (top && String(top.team_id) === String(step.teamId)) throw new Error(`${bal.name} already has the highest bid`);
          if (cfg.squad_max && bal.squad >= cfg.squad_max) throw new Error(`${bal.name} has a full squad (${cfg.squad_max})`);
          const min = top ? Number(top.amount) + cfg.min_increment : Number(p.base_credit);
          const amount = step.amount ? Number(step.amount) : min;
          if (!Number.isFinite(amount) || amount < min) throw new Error(`The bid must be at least ${min}${top ? ` (highest ${Number(top.amount)} + ${cfg.min_increment})` : ' (base credit)'}`);
          if (top && (amount - Number(top.amount)) % cfg.min_increment !== 0) throw new Error(`Bids rise in steps of ${cfg.min_increment}`);
          if (amount > bal.available) {
            const why = `Bid of ${amount} for ${p.name} is over the available credit (${bal.available})`;
            if (cfg.overbid.mode !== 'ALLOW_AND_MARK') {
              await tx`insert into cmp_auction_bid ${tx({ auction_id: auctionId, player_id: p.id, team_id: step.teamId, amount, round_no: p.round_no, valid_flag: 'N', note: 'Over the credit limit', bid_by: u.username })}`;
              if (cfg.overbid.mode === 'REJECT_AND_MARK') await mark(tx, auction, String(step.teamId), cfg.overbid.mark, why, 'AUCTION_OVERBID', u.username, String(p.id));
              await bump(tx, auctionId);
              // the refused bid and its mark are kept (the transaction is committed, not rolled back)
              msg = `REFUSED: ${why}.${cfg.overbid.mode === 'REJECT_AND_MARK' ? ` Fair play mark ${cfg.overbid.mark} for ${bal.name}.` : ''}`;
              return;
            }
            await mark(tx, auction, String(step.teamId), cfg.overbid.mark, why, 'AUCTION_OVERBID', u.username, String(p.id));
          }
          await tx`insert into cmp_auction_bid ${tx({ auction_id: auctionId, player_id: p.id, team_id: step.teamId, amount, round_no: p.round_no, note: amount > bal.available ? 'Over the credit limit' : null, bid_by: u.username })}`;
          msg = `${bal.name} bids ${amount}`;
        } else if (step.kind === 'UNDO') {
          if (!top) throw new Error('No bid to undo');
          await tx`delete from cmp_auction_bid where id = ${top.id}`;
          msg = 'Last bid removed';
        } else if (step.kind === 'SELL') {
          if (!top) throw new Error('No bids – mark the player unsold');
          await tx`update cmp_auction_player set status_code = 'SOLD', team_id = ${top.team_id}, price = ${top.amount}, sold_at = now() where id = ${p.id}`;
          await syncPlayTeam(tx, auction, String(p.id));
          await tx`update cmp_auction set current_player_id = null where id = ${auctionId}`;
          const [t] = await tx`select name from cmp_team where id = ${top.team_id}`;
          msg = `SOLD: ${p.name} to ${t.name} for ${Number(top.amount)}`;
        } else if (step.kind === 'UNSOLD') {
          if (top) throw new Error('The player has bids – sell, or undo the bids first');
          await tx`update cmp_auction_player set status_code = 'UNSOLD' where id = ${p.id}`;
          await tx`update cmp_auction set current_player_id = null where id = ${auctionId}`;
          msg = `UNSOLD: ${p.name}`;
        }
      }
    }
    await bump(tx, auctionId);
  });
  return msg;
}

/** Live view: the player up, bids, teams and the user's own teams. */
export async function liveState(u: SessionUser, auctionId: string) {
  const a = await loadAuction(auctionId, u.enterpriseId);
  if (!a) return null;
  const role = await auctionRole(u, auctionId);
  if (!role.viewer) return null;
  const teams = await teamBalances(a);
  const players = await auctionPlayers(auctionId);
  const cur = players.find((p) => String(p.id) === String(a.current_player_id ?? ''));
  const bids = cur ? await sql`select b.amount, b.valid_flag, b.note, b.bid_at, b.team_id, t.name team from cmp_auction_bid b join cmp_team t on t.id = b.team_id
    where b.player_id = ${cur.id} and b.round_no = ${cur.round_no} order by b.id desc limit 12` : [];
  const top = bids.find((b) => b.valid_flag === 'Y');
  const recent = await sql`select p.id, ${playerName} name, p.status_code, p.price, t.name team from cmp_auction_player p left join cmp_guest g on g.id = p.guest_id left join cmp_team t on t.id = p.team_id
    where p.auction_id = ${auctionId} and p.status_code in ('SOLD', 'UNSOLD') order by p.sold_at desc nulls last, p.id desc limit 8`;
  const profile = cur ? await playerProfile({ personId: cur.person_id ? String(cur.person_id) : null, guestId: cur.guest_id ? String(cur.guest_id) : null }, String(a.competition_id)) : null;
  return {
    seq: Number(a.change_seq), status: a.status_code, name: a.name, competition: a.competition_name, round: a.round_no, auctioneer: role.auctioneer, myTeams: role.teams,
    increment: a.cfg.min_increment, overbid: a.cfg.overbid.mode, bidByOwners: a.cfg.bid_by_owners,
    player: cur ? { id: String(cur.id), name: cur.name, number: cur.number, category: cur.eligible_names || cur.category_name, base: Number(cur.base_credit), state: cur.level_code !== 'NONE', level: levelLabel(cur.level_code), profile, school: cur.school_name, round: cur.round_no,
      photo: cur.has_photo ? `/api/auction/${auctionId}/photo/${cur.id}` : null } : null,
    top: top ? { team: top.team, teamId: String(top.team_id), amount: Number(top.amount) } : null,
    nextMin: cur ? (top ? Number(top.amount) + a.cfg.min_increment : Number(cur.base_credit)) : null,
    bids: bids.map((b) => ({ team: b.team, amount: Number(b.amount), ok: b.valid_flag === 'Y', note: b.note, at: b.bid_at })),
    teams: teams.map((t) => ({ id: t.team_id, name: t.name, colour: t.colour, logo: t.has_logo ? `/api/team-logo/${t.team_id}` : null, total: t.total, spent: t.spent, available: t.available, squad: t.squad, marks: t.marks, missing: t.missing })),
    pool: players.filter((p) => p.status_code === 'POOL' && String(p.id) !== String(a.current_player_id ?? '')).map((p) => ({ id: String(p.id), name: p.name, category: p.category_name, base: Number(p.base_credit), round: p.round_no })),
    counts: { pool: players.filter((p) => p.status_code === 'POOL').length, sold: players.filter((p) => p.status_code === 'SOLD').length, unsold: players.filter((p) => p.status_code === 'UNSOLD').length, retained: players.filter((p) => p.status_code === 'RETAINED').length },
    recent: recent.map((r) => ({ name: r.name, status: r.status_code, price: r.price === null ? null : Number(r.price), team: r.team })),
  };
}
export type LiveState = NonNullable<Awaited<ReturnType<typeof liveState>>>;

/** Close: the mandatory category rule gives its marks. */
export async function closeAuction(u: SessionUser, auction: any) {
  const teams = await teamBalances(auction);
  const lines: string[] = [];
  await sql.begin(async (tx) => {
    if (auction.current_player_id) throw new Error('A player is still up – sell the player or mark unsold first');
    await tx`delete from cmp_fairplay where auction_id = ${auction.id} and source_code = 'AUCTION_MANDATORY'`;
    for (const t of teams) {
      if (!t.missing.length) continue;
      const pts = auction.cfg.mandatory.per === 'CATEGORY' ? auction.cfg.mandatory.mark * t.missing.length : auction.cfg.mandatory.mark;
      await mark(tx, auction, t.team_id, pts, `No player bought in: ${t.missing.join(', ')}`, 'AUCTION_MANDATORY', u.username);
      lines.push(`${t.name} ${pts}`);
    }
    await tx`update cmp_auction set status_code = 'CLOSED', last_updated_by = ${u.username} where id = ${auction.id}`;
    await bump(tx, auction.id);
  });
  return lines;
}
