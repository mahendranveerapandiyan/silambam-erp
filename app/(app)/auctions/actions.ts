'use server';
import { sql } from '@/lib/db';
import { requirePriv, requireUser, can } from '@/lib/auth';
import { loadCompetition, compCategories, registrableStudents, registrationState, categoryOpen, eligible, ruleNamer } from '@/lib/cmpCompetition';
import { feeFor, notifyRegistered } from '@/lib/cmpRegister';
import type { Rule } from '@/lib/tournament';
import { act, backOf, formObj } from '@/lib/util';
import { notify } from '@/lib/notifications';
import { loadAuction, auctionConfig, fillPool, syncPlayTeam, closeAuction, teamBalances, auctionRole, eligibilityOf, baseFor, LEVELS } from '@/lib/auction';
import { cancelDemandIfUnpaid } from '@/lib/fees';

const AUC = 'CD_AUCTION_PRV';
const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v));

async function mine(id: string) {
  const u = await requirePriv(AUC, 'WRITE');
  const a = await loadAuction(id, u.enterpriseId);
  if (!a) throw new Error('Auction not found');
  return { u, a };
}

export async function createAuction(fd: FormData) {
  const u = await requirePriv(AUC, 'WRITE');
  await act(backOf(fd, '/auctions'), async () => {
    const o = formObj(fd);
    if (!o.name || !o.competition_id) throw new Error('Enter the name and choose the competition');
    const [c] = await sql`select id from cmp_competition where id = ${o.competition_id} and enterprise_id = ${u.enterpriseId}`;
    if (!c) throw new Error('Competition not found');
    const [prev] = o.previous_auction_id ? await sql`select id from cmp_auction where id = ${o.previous_auction_id} and enterprise_id = ${u.enterpriseId}` : [];
    const [a] = await sql`insert into cmp_auction ${sql({ enterprise_id: u.enterpriseId, competition_id: c.id, name: o.name, auction_date: o.auction_date, previous_auction_id: prev?.id ?? null, config: {} as any, created_by: u.username, last_updated_by: u.username })} returning id`;
    // the individual categories of the competition, base credit 200 / 300 (100 / 200 for "below 10" categories)
    for (const k of await sql`select cc.id, k.name from cmp_comp_category cc join cmp_category k on k.id = cc.category_id where cc.competition_id = ${c.id}`) {
      const young = /(below|under|u)[\s-]*(10|ten)\b/i.test(k.name);
      await sql`insert into cmp_auction_category ${sql({ auction_id: a.id, comp_category_id: k.id, base_normal: young ? 100 : 200, base_state: young ? 200 : 300, base_national: young ? 300 : 400, base_international: young ? 400 : 500 })}`;
    }
    for (const t of await sql`select team_id from cmp_competition_team where competition_id = ${c.id}`) await sql`insert into cmp_auction_team (auction_id, team_id) values (${a.id}, ${t.team_id}) on conflict do nothing`;
    return { to: `/auctions/${a.id}`, msg: 'Auction created with the categories and teams of the competition. Check the rules, owners and base credits, then fill the player pool.' };
  });
}

export async function saveAuctionRules(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    const o = formObj(fd);
    const cfg = auctionConfig({
      credit_per_category: o.credit_per_category, fixed_total: o.credit_mode === 'FIXED' ? o.fixed_total : null, min_increment: o.min_increment,
      max_retain: o.max_retain, retain_one_season: o.retain_one_season === 'Y', squad_max: o.squad_max,
      overbid: { mode: o.overbid_mode, mark: o.overbid_mark }, mandatory: { mark: o.mandatory_mark, per: o.mandatory_per }, order: o.order, bid_by_owners: o.bid_by_owners === 'Y',
    });
    if (cfg.overbid.mark > 0 || cfg.mandatory.mark > 0) throw new Error('Penalty marks must be 0 or negative (e.g. -1)');
    const [prev] = o.previous_auction_id ? await sql`select id from cmp_auction where id = ${o.previous_auction_id} and enterprise_id = ${u.enterpriseId} and id <> ${id}` : [];
    await sql`update cmp_auction set name = ${o.name ?? a.name}, auction_date = ${o.auction_date}, previous_auction_id = ${prev?.id ?? null}, config = ${cfg as any}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    return { msg: 'Auction rules saved.' };
  });
}

export async function saveAuctionCategories(id: string, fd: FormData) {
  const { a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=rules`), async () => {
    const o = formObj(fd);
    const chosen = new Set(fd.getAll('cat').map(String));
    const all = await sql`select cc.id from cmp_comp_category cc where cc.competition_id = ${a.competition_id}`;
    for (const k of all) {
      const kid = String(k.id);
      if (!chosen.has(kid)) {
        const [used] = await sql`select 1 from cmp_auction_player where auction_id = ${id} and comp_category_id = ${kid} and status_code in ('SOLD', 'RETAINED') limit 1`;
        if (used) throw new Error('A category with sold players cannot be taken out');
        await sql`delete from cmp_auction_player where auction_id = ${id} and comp_category_id = ${kid}`;
        await sql`delete from cmp_auction_category where auction_id = ${id} and comp_category_id = ${kid}`;
        continue;
      }
      const v = { base_normal: num(o[`bn_${kid}`]) ?? 200, base_state: num(o[`bs_${kid}`]) ?? 300, base_national: num(o[`bnat_${kid}`]) ?? 400, base_international: num(o[`bint_${kid}`]) ?? 500, mandatory_flag: o[`m_${kid}`] === 'Y' ? 'Y' : 'N' };
      if ([v.base_normal, v.base_state, v.base_national, v.base_international].some((x) => x < 0)) throw new Error('Base credits must be 0 or more');
      await sql`insert into cmp_auction_category ${sql({ auction_id: id, comp_category_id: kid, ...v })} on conflict (auction_id, comp_category_id) do update set base_normal = excluded.base_normal, base_state = excluded.base_state,
        base_national = excluded.base_national, base_international = excluded.base_international, mandatory_flag = excluded.mandatory_flag`;
      // players still in the pool follow the new base credit of their level
      await sql`update cmp_auction_player set base_credit = case level_code when 'INTERNATIONAL' then ${v.base_international}::numeric when 'NATIONAL' then ${v.base_national}::numeric
          when 'STATE' then ${v.base_state}::numeric else ${v.base_normal}::numeric end
        where auction_id = ${id} and comp_category_id = ${kid} and status_code in ('POOL', 'UNSOLD')`;
    }
    return { msg: 'Categories and base credits saved.' };
  });
}

export async function saveAuctionTeam(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=teams`), async () => {
    const o = formObj(fd);
    if (!o.team_id) throw new Error('Choose the team');
    const [t] = await sql`select id from cmp_team where id = ${o.team_id} and enterprise_id = ${u.enterpriseId}`;
    if (!t) throw new Error('Team not found');
    if (o.owner_user_id && o.owner_user_id === o.co_owner_user_id) throw new Error('The owner and co-owner must be different people');
    for (const uid of [o.owner_user_id, o.co_owner_user_id].filter(Boolean)) {
      const [x] = await sql`select 1 from user_account where id = ${uid} and enterprise_id = ${u.enterpriseId} and active_flag = 'Y'`;
      if (!x) throw new Error('Choose an active login for the owner / co-owner');
    }
    // the same co-owner is not given the same team in consecutive seasons
    if (o.co_owner_user_id && a.previous_auction_id) {
      const [rep] = await sql`select 1 from cmp_auction_team where auction_id = ${a.previous_auction_id} and team_id = ${t.id} and co_owner_user_id = ${o.co_owner_user_id}`;
      if (rep && o.allow_repeat !== 'Y') throw new Error('This co-owner had the same team in the previous season. Choose another co-owner, or tick "allow the same co-owner again".');
    }
    const ownerName = o.owner_name ?? (o.owner_user_id ? (await sql`select display_name from user_account where id = ${o.owner_user_id}`)[0]?.display_name : null);
    const coName = o.co_owner_name ?? (o.co_owner_user_id ? (await sql`select display_name from user_account where id = ${o.co_owner_user_id}`)[0]?.display_name : null);
    await sql`insert into cmp_auction_team ${sql({ auction_id: id, team_id: t.id, owner_name: ownerName, owner_user_id: o.owner_user_id, co_owner_name: coName, co_owner_user_id: o.co_owner_user_id, credit_override: num(o.credit_override) })}
      on conflict (auction_id, team_id) do update set owner_name = excluded.owner_name, owner_user_id = excluded.owner_user_id, co_owner_name = excluded.co_owner_name,
        co_owner_user_id = excluded.co_owner_user_id, credit_override = excluded.credit_override`;
    await sql`insert into cmp_competition_team (competition_id, team_id) select ${a.competition_id}, ${t.id} where not exists (select 1 from cmp_competition_team where competition_id = ${a.competition_id} and team_id = ${t.id})`;
    return { msg: 'Team saved.' };
  });
}

export async function removeAuctionTeam(id: string, teamId: string, fd: FormData) {
  await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=teams`), async () => {
    const [used] = await sql`select 1 from cmp_auction_player where auction_id = ${id} and team_id = ${teamId} and status_code in ('SOLD', 'RETAINED') limit 1`;
    if (used) throw new Error('This team has players – return them first');
    await sql`delete from cmp_auction_bid where auction_id = ${id} and team_id = ${teamId}`;
    await sql`delete from cmp_auction_team where auction_id = ${id} and team_id = ${teamId}`;
    return { msg: 'Team taken out of the auction.' };
  });
}

/** Random co-owners: each team gets one of the chosen logins, not the one it had last season. */
export async function randomCoOwners(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=teams`), async () => {
    const pool = fd.getAll('pool').map(String).filter((x) => /^\d+$/.test(x));
    const teams = await sql`select team_id, owner_user_id from cmp_auction_team where auction_id = ${id} order by team_id`;
    if (pool.length < teams.length) throw new Error(`Tick at least ${teams.length} logins (one per team)`);
    const last = new Map((a.previous_auction_id ? await sql`select team_id, co_owner_user_id from cmp_auction_team where auction_id = ${a.previous_auction_id}` : []).map((r) => [String(r.team_id), String(r.co_owner_user_id ?? '')]));
    for (let attempt = 0; attempt < 200; attempt++) {
      const shuffled = [...pool].sort(() => Math.random() - 0.5);
      const ok = teams.every((t, i) => shuffled[i] !== last.get(String(t.team_id)) && shuffled[i] !== String(t.owner_user_id ?? ''));
      if (!ok) continue;
      for (const [i, t] of teams.entries()) {
        const [x] = await sql`select display_name from user_account where id = ${shuffled[i]} and enterprise_id = ${u.enterpriseId}`;
        await sql`update cmp_auction_team set co_owner_user_id = ${shuffled[i]}, co_owner_name = ${x?.display_name ?? null} where auction_id = ${id} and team_id = ${t.team_id}`;
      }
      return { msg: 'Co-owners assigned at random (none has the team they had last season).' };
    }
    throw new Error('No random assignment avoids last season’s pairs – tick more logins');
  });
}

export async function fillAuctionPool(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=pool`), async () => {
    const n = await fillPool(a, u.username);
    return { msg: n ? `${n} registered player(s) added to the pool.` : 'The pool already has all the registered players.' };
  });
}

/** Pool rows: played a state match (base credit follows), base credit, order. */
export async function savePool(id: string, fd: FormData) {
  const { a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=pool`), async () => {
    const o = formObj(fd);
    const cats = new Map((await sql`select * from cmp_auction_category where auction_id = ${id}`).map((k) => [String(k.comp_category_id), k]));
    for (const p of await sql`select * from cmp_auction_player where auction_id = ${id} and status_code in ('POOL', 'UNSOLD')`) {
      const pid = String(p.id);
      if (!(`order_${pid}` in o) && !(`base_${pid}` in o)) continue;
      const level = LEVELS.some(([x]) => x === o[`level_${pid}`]) ? o[`level_${pid}`]! : p.level_code;
      const k = cats.get(String(p.comp_category_id));
      let base = num(o[`base_${pid}`]);
      if (level !== p.level_code || base === null) base = k ? baseFor(k, level) : Number(p.base_credit);
      await sql`update cmp_auction_player set level_code = ${level}, state_flag = ${level === 'NONE' ? 'N' : 'Y'}, base_credit = ${base}, order_no = ${num(o[`order_${pid}`]) ?? p.order_no} where id = ${pid}`;
    }
    await sql`update cmp_auction set change_seq = change_seq + 1 where id = ${a.id}`;
    return { msg: 'Pool saved.' };
  });
}

/** Retain a player of the previous auction for the team that had them, at the last price. */
export async function retainPlayer(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=pool`), async () => {
    const o = formObj(fd);
    if (a.status_code !== 'DRAFT') throw new Error('Retentions are made before the auction starts');
    if (!a.previous_auction_id) throw new Error('Choose the previous auction (season) on the Rules tab first');
    const [p] = await sql`select * from cmp_auction_player where id = ${o.player_id} and auction_id = ${id}`;
    if (!p) throw new Error('Choose a player of the pool');
    const [prev] = await sql`select * from cmp_auction_player where auction_id = ${a.previous_auction_id} and status_code in ('SOLD', 'RETAINED')
      and ((person_id is not null and person_id = ${p.person_id}) or (guest_id is not null and guest_id = ${p.guest_id}))`;
    if (!prev) throw new Error('This player was not in a team in the previous auction');
    if (a.cfg.retain_one_season && prev.status_code === 'RETAINED') throw new Error('This player was already retained last season – a player can be retained only once; they go back to the auction');
    const [inTeam] = await sql`select 1 from cmp_auction_team where auction_id = ${id} and team_id = ${prev.team_id}`;
    if (!inTeam) throw new Error('The team that had this player is not in this auction');
    const [{ n }] = await sql`select count(*)::int n from cmp_auction_player where auction_id = ${id} and team_id = ${prev.team_id} and status_code = 'RETAINED'`;
    if (n >= a.cfg.max_retain) throw new Error(`The team has already retained ${a.cfg.max_retain} player(s)`);
    await sql.begin(async (tx) => {
      await tx`update cmp_auction_player set status_code = 'RETAINED', team_id = ${prev.team_id}, price = ${prev.price}, sold_at = now(), note = 'Retained at last season''s price' where id = ${p.id}`;
      await syncPlayTeam(tx, a, String(p.id));
      await tx`update cmp_auction set change_seq = change_seq + 1, last_updated_by = ${u.username} where id = ${id}`;
    });
    return { msg: `Retained for ${Number(prev.price)} credits.` };
  });
}

/** Undo a retention, return a bought player (credit restored, back to the unsold pool) or withdraw a player. */
export async function playerAction(id: string, playerId: string, kind: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=squads`), async () => {
    const [p] = await sql`select * from cmp_auction_player where id = ${playerId} and auction_id = ${id}`;
    if (!p) throw new Error('Player not found');
    await sql.begin(async (tx) => {
      if (kind === 'RETURN') {
        if (!['SOLD', 'RETAINED'].includes(p.status_code)) throw new Error('Only a bought / retained player can be returned');
        await tx`update cmp_auction_player set status_code = ${p.status_code === 'RETAINED' ? 'POOL' : 'UNSOLD'}, team_id = null, price = null, note = ${`Returned by the team (${Number(p.price)} credits restored)`} where id = ${playerId}`;
      } else if (kind === 'WITHDRAW') {
        await tx`update cmp_auction_player set status_code = 'WITHDRAWN', note = ${`Withdrew from the tournament${p.team_id ? ` (was in a team for ${Number(p.price)})` : ''}`}, team_id = null, price = null where id = ${playerId}`;
        if (String(a.current_player_id ?? '') === playerId) await tx`update cmp_auction set current_player_id = null where id = ${id}`;
      } else if (kind === 'REPOOL') {
        if (p.status_code !== 'WITHDRAWN' && p.status_code !== 'UNSOLD') throw new Error('Only an unsold / withdrawn player goes back to the pool');
        await tx`update cmp_auction_player set status_code = 'POOL', note = null where id = ${playerId}`;
      } else throw new Error('Unknown step');
      await syncPlayTeam(tx, a, playerId);
      await tx`update cmp_auction set change_seq = change_seq + 1, last_updated_by = ${u.username} where id = ${id}`;
    });
    return { msg: kind === 'RETURN' ? 'Player returned – the credit is back with the team.' : kind === 'WITHDRAW' ? 'Player withdrawn. The team may pick a replacement from the unsold players.' : 'Back in the pool.' };
  });
}

/** A replacement (withdrawn player) or late pick: an unsold player given to a team at a price. */
export async function assignUnsold(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=squads`), async () => {
    const o = formObj(fd);
    const [p] = await sql`select * from cmp_auction_player where id = ${o.player_id} and auction_id = ${id} and status_code in ('UNSOLD', 'POOL')`;
    if (!p) throw new Error('Choose an unsold player');
    const bal = (await teamBalances(a)).find((t) => t.team_id === String(o.team_id));
    if (!bal) throw new Error('Choose the team');
    const price = num(o.price) ?? Number(p.base_credit);
    if (price > bal.available) throw new Error(`${bal.name} has ${bal.available} credits left`);
    await sql.begin(async (tx) => {
      await tx`update cmp_auction_player set status_code = 'SOLD', team_id = ${bal.team_id}, price = ${price}, sold_at = now(), note = ${o.note || 'Replacement from the unsold players'} where id = ${p.id}`;
      await syncPlayTeam(tx, a, String(p.id));
      await tx`update cmp_auction set change_seq = change_seq + 1, last_updated_by = ${u.username} where id = ${id}`;
    });
    return { msg: `Given to ${bal.name} for ${price}.` };
  });
}

/** Unsold players come back for another round. */
export async function nextRound(id: string, fd: FormData) {
  const { a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    const r = await sql`update cmp_auction_player set status_code = 'POOL', round_no = ${a.round_no + 1} where auction_id = ${id} and status_code = 'UNSOLD' returning id`;
    if (!r.length) throw new Error('No unsold players');
    await sql`update cmp_auction set round_no = round_no + 1, change_seq = change_seq + 1 where id = ${id}`;
    return { msg: `Round ${a.round_no + 1}: ${r.length} unsold player(s) back in the pool.` };
  });
}

export async function closeAuctionAction(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    const lines = await closeAuction(u, a);
    return { msg: `Auction closed.${lines.length ? ` Mandatory category marks: ${lines.join(', ')}.` : ' Every team has a player in each mandatory category.'}` };
  });
}

export async function reopenAuction(id: string, fd: FormData) {
  await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    await sql`update cmp_auction set status_code = 'PAUSED', change_seq = change_seq + 1 where id = ${id} and status_code = 'CLOSED'`;
    await sql`delete from cmp_fairplay where auction_id = ${id} and source_code = 'AUCTION_MANDATORY'`;
    return { msg: 'Auction reopened (paused). The mandatory category marks are removed until it is closed again.' };
  });
}

/** Auction marks: conduct marks given by the committee / auctioneer, removable. */
export async function addAuctionMark(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=marks`), async () => {
    const o = formObj(fd);
    const pts = num(o.points);
    if (!o.team_id || pts === null || !o.reason) throw new Error('Choose the team and enter the points and the reason');
    await sql`insert into cmp_fairplay ${sql({ competition_id: a.competition_id, team_id: o.team_id, points: pts, reason: o.reason, source_code: 'AUCTION_CONDUCT', auction_id: id, created_by: u.username })}`;
    return { msg: 'Fair play mark recorded.' };
  });
}

export async function deleteAuctionMark(id: string, markId: string, fd: FormData) {
  await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=marks`), async () => {
    await sql`delete from cmp_fairplay where id = ${markId} and auction_id = ${id}`;
    return { msg: 'Mark removed.' };
  });
}

/** Tell the owners / co-owners: the player list is ready, and the auction date. */
export async function notifyOwners(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}?tab=teams`), async () => {
    const ids = (await sql`select owner_user_id, co_owner_user_id from cmp_auction_team where auction_id = ${id}`).flatMap((r) => [r.owner_user_id, r.co_owner_user_id]).filter(Boolean);
    if (!ids.length) throw new Error('No owner / co-owner has a login yet');
    const n = await notify(sql, u.enterpriseId, ids, { category: 'INFO', title: `Player auction: ${a.name}`, body: `The registered players are ready for your preparation${a.auction_date ? `. Auction on ${a.auction_date}` : ''}. Open the auction to see the players, your credit and to bid when it is live.`, link: `/auction-live/${id}`, actor: u.displayName });
    return { msg: `Sent to ${n} login(s).` };
  });
}

// ------------------------------------------------------------------ player registration for the auction (masters and admins)
/** Masters (own students) and auctioneers / organisers (all): register players into the auction – the competition entry is made too. */
export async function registerAuctionPlayers(id: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/auctions/${id}/register`), async () => {
    const admin = can(u, AUC, 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
    if (!admin && !can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') && !can(u, 'CD_COMPETITION_GUEST_PRV', 'WRITE')) throw new Error('You cannot register players');
    const a = await loadAuction(id, u.enterpriseId);
    if (!a) throw new Error('Auction not found');
    if (a.status_code === 'CLOSED') throw new Error('The auction is closed');
    if (!admin && a.status_code !== 'DRAFT') throw new Error('The auction has started – ask the auctioneer to add players');
    const c = await loadCompetition(String(a.competition_id), u.enterpriseId);
    if (!c) throw new Error('Competition not found');
    // picks: p<person> (student) or g<guest> (a guest entered in the competition – admins); level and base category per player
    const picks = [...new Set(fd.getAll('pick').map(String).filter((v) => /^[pg]\d+$/.test(v)))];
    if (!picks.length) throw new Error('Tick the players to send to the pool');
    const o = formObj(fd);
    const acs = new Map((await sql`select * from cmp_auction_category where auction_id = ${id}`).map((r) => [String(r.comp_category_id), r]));
    const mine = new Set(admin || can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') ? (await registrableStudents(u, c)).map((s) => String(s.row.person_id)) : []);
    const el = await eligibilityOf(u.enterpriseId, String(c.id));
    let n = 0;
    await sql.begin(async (tx) => {
      const [{ mx }] = await tx`select coalesce(max(order_no), 0)::int mx from cmp_auction_player where auction_id = ${id}`;
      let order = mx;
      for (const key of picks) {
        let fits: { k: any; e: { ok: boolean; why: string[] } }[], who: Record<string, string>, name: string;
        if (key.startsWith('g')) {
          if (!admin && !can(u, 'CD_COMPETITION_GUEST_PRV', 'WRITE')) throw new Error('You cannot send guest participants to the pool');
          const [g] = await tx`select g.* from cmp_guest g where g.id = ${key.slice(1)} and g.enterprise_id = ${u.enterpriseId}`;
          if (!g) throw new Error('Guest not found');
          fits = el.guest(g); who = { guest_id: String(g.id) }; name = g.full_name;
        } else {
          const pid = key.slice(1);
          if (!mine.has(pid)) throw new Error('You can register only your own students');
          fits = el.student(pid); who = { person_id: pid }; name = (await tx`select trim(concat_ws(' ', first_name, last_name)) n from person_f where id = ${pid} order by effective_start_date desc limit 1`)[0]?.n ?? 'Student';
        }
        const ok = fits.filter((f) => f.e.ok && acs.has(String(f.k.id))).map((f) => String(f.k.id));
        if (!ok.length) throw new Error(`${name} does not fall under any auction category`);
        const baseCat = ok.includes(String(o[`base_${key}`])) ? String(o[`base_${key}`]) : ok[0];
        const level = LEVELS.some(([x]) => x === o[`level_${key}`]) ? o[`level_${key}`]! : 'NONE';
        const r = await tx`insert into cmp_auction_player ${tx({ auction_id: id, ...who, comp_category_id: baseCat, eligible_categories: ok as any, level_code: level, state_flag: level === 'NONE' ? 'N' : 'Y',
          base_credit: baseFor(acs.get(baseCat)!, level), order_no: order + 1, note: `Sent to the pool by ${u.displayName}` })} on conflict do nothing returning id`;
        if (r.length) { order++; n++; }
      }
      await tx`update cmp_auction set change_seq = change_seq + 1 where id = ${id}`;
    });
    return { msg: `${n} player(s) sent to the auction pool. After the auction, each team enters its players in the categories they can play.` };
  });
}

/** Take a player out of the pool before the auction (masters: their own students; the competition entry stays). */
export async function unregisterAuctionPlayer(id: string, playerId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/auctions/${id}/register`), async () => {
    const admin = can(u, AUC, 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
    if (!admin && !can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE')) throw new Error('You cannot change players');
    const a = await loadAuction(id, u.enterpriseId);
    if (!a) throw new Error('Auction not found');
    const [p] = await sql`select * from cmp_auction_player where id = ${playerId} and auction_id = ${id}`;
    if (!p || p.status_code !== 'POOL' || String(a.current_player_id ?? '') === playerId) throw new Error('Only a player waiting in the pool can be taken out');
    if (!admin) {
      if (a.status_code !== 'DRAFT') throw new Error('The auction has started');
      const c = await loadCompetition(String(a.competition_id), u.enterpriseId);
      if (!(await registrableStudents(u, c!)).some((s) => String(s.row.person_id) === String(p.person_id))) throw new Error('Not your student');
    }
    await sql`delete from cmp_auction_player where id = ${playerId}`;
    await sql`update cmp_auction set change_seq = change_seq + 1 where id = ${id}`;
    return { msg: 'Taken out of the auction pool.' };
  });
}

// ------------------------------------------------------------------ squad: the team enters its players in the categories they can play
/** The players a team owns, entered (ticked) in any individual category they are eligible for; unticked entries are withdrawn. */
export async function saveSquadEntries(id: string, teamId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/auction-live/${id}/squad?team=${teamId}`), async () => {
    const a = await loadAuction(id, u.enterpriseId);
    if (!a) throw new Error('Auction not found');
    const role = await auctionRole(u, id);
    if (!role.auctioneer && !role.teams.includes(String(teamId))) throw new Error('Only the auctioneer or the owners of this team can do this');
    const el = await eligibilityOf(u.enterpriseId, String(a.competition_id));
    const owned = await sql`select p.*, g.full_name guest_name, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = p.person_id order by effective_start_date desc limit 1) person_name
      from cmp_auction_player p left join cmp_guest g on g.id = p.guest_id where p.auction_id = ${id} and p.team_id = ${teamId} and p.status_code in ('SOLD', 'RETAINED')`;
    const want = new Set(fd.getAll('entry').map(String));
    let added = 0, removed = 0, fees = 0;
    const kept: string[] = [];
    await sql.begin(async (tx) => {
      for (const p of owned) {
        const key = p.person_id ? `p${p.person_id}` : `g${p.guest_id}`;
        const name = p.person_name ?? p.guest_name;
        const fits = p.person_id ? el.student(String(p.person_id)) : el.guest((await tx`select * from cmp_guest where id = ${p.guest_id}`)[0]);
        for (const { k, e } of fits) {
          if (k.competition_type === 'TEAM') continue; // team categories below
          const ticked = want.has(`${key}:${k.id}`);
          const [cur] = await tx`select * from cmp_entry where comp_category_id = ${k.id} and status_code <> 'WITHDRAWN'
            and ${p.person_id ? tx`person_id = ${p.person_id}` : tx`guest_id = ${p.guest_id}`}`;
          if (ticked && !cur) {
            if (!e.ok) throw new Error(`${name} cannot play ${k.name}: ${e.why.join('; ')}`);
            const cs = await categoryOpen(k);
            if (!cs.open || cs.fixtures) throw new Error(`${k.name}: ${cs.why}`);
            await tx`delete from cmp_entry where comp_category_id = ${k.id} and status_code = 'WITHDRAWN' and ${p.person_id ? tx`person_id = ${p.person_id}` : tx`guest_id = ${p.guest_id}`}`;
            // a guest's fee is payable by their school (Guest Fees); a student's goes on their fee page
            const [en] = await tx`insert into cmp_entry ${tx({ comp_category_id: k.id, person_id: p.person_id, guest_id: p.guest_id, play_team_id: teamId, registered_by: u.username,
              fee_amount: p.guest_id && k.fee ? Number(k.fee) : null })} returning id`;
            if (p.person_id && (await feeFor(tx, u, el.c, k, String(p.person_id), String(en.id)))) fees++;
            added++;
          } else if (ticked && cur && String(cur.play_team_id ?? '') !== String(teamId)) {
            await tx`update cmp_entry set play_team_id = ${teamId} where id = ${cur.id}`;
          } else if (!ticked && cur) {
            const [used] = await tx`select 1 from cmp_bout where red_entry_id = ${cur.id} or blue_entry_id = ${cur.id} union all select 1 from cmp_skill_score where entry_id = ${cur.id} limit 1`;
            if (used) { kept.push(`${name} – ${k.name}`); continue; }
            if (cur.fee_demand_id) await cancelDemandIfUnpaid(tx as any, String(cur.fee_demand_id));
            await tx`update cmp_entry set status_code = 'WITHDRAWN' where id = ${cur.id}`;
            removed++;
          }
        }
      }
      // team categories: the ticked players are the members of the team's entry (students only – guests cannot be team members)
      for (const k of el.cats.filter((x) => x.competition_type === 'TEAM')) {
        const members: string[] = [];
        for (const p of owned) {
          if (!want.has(`${p.person_id ? `p${p.person_id}` : `g${p.guest_id}`}:${k.id}`)) continue;
          const name = p.person_name ?? p.guest_name;
          if (!p.person_id) throw new Error(`${name}: guests cannot be members of a team entry`);
          const f = el.student(String(p.person_id)).find((x) => String(x.k.id) === String(k.id));
          if (!f?.e.ok) throw new Error(`${name} cannot play ${k.name}: ${f?.e.why.join('; ') ?? 'not an active student'}`);
          members.push(String(p.person_id));
        }
        const [cur] = await tx`select * from cmp_entry where comp_category_id = ${k.id} and team_id = ${teamId} and status_code <> 'WITHDRAWN'`;
        const curMembers = cur ? (await tx`select person_id from cmp_entry_member where entry_id = ${cur.id} and substitute_flag = 'N'`).map((r) => String(r.person_id)) : [];
        if (!members.length && !cur) continue;
        const same = members.length === curMembers.length && members.every((m) => curMembers.includes(m));
        if (same) continue;
        const used = cur ? (await tx`select 1 from cmp_bout where red_entry_id = ${cur.id} or blue_entry_id = ${cur.id} union all select 1 from cmp_skill_score where entry_id = ${cur.id} limit 1`).length > 0 : false;
        if (used) { kept.push(`${k.name} (team already played – members kept)`); continue; }
        if (!members.length) {
          if (cur.fee_demand_id) await cancelDemandIfUnpaid(tx as any, String(cur.fee_demand_id));
          await tx`update cmp_entry set status_code = 'WITHDRAWN' where id = ${cur.id}`;
          removed++;
          continue;
        }
        if (k.min_members && members.length < k.min_members) throw new Error(`${k.name} needs at least ${k.min_members} member(s) – ${members.length} ticked`);
        if (k.max_members && members.length > k.max_members) throw new Error(`${k.name} allows at most ${k.max_members} member(s) – ${members.length} ticked`);
        const [busy] = await tx`select (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = m.person_id order by effective_start_date desc limit 1) n, t.name team
          from cmp_entry_member m join cmp_entry e on e.id = m.entry_id join cmp_team t on t.id = e.team_id
          where e.comp_category_id = ${k.id} and e.status_code <> 'WITHDRAWN' and e.team_id <> ${teamId} and m.person_id in ${tx(members)} limit 1`;
        if (busy) throw new Error(`${busy.n} is already in ${busy.team} in ${k.name}`);
        let entryId = cur?.id;
        if (!cur) {
          const cs = await categoryOpen(k);
          if (!cs.open || cs.fixtures) throw new Error(`${k.name}: ${cs.why}`);
          const [{ n: cnt }] = await tx`select count(*)::int n from cmp_entry where comp_category_id = ${k.id} and team_id is not null and status_code <> 'WITHDRAWN'`;
          if (k.max_teams && cnt >= k.max_teams) throw new Error(`${k.name} is full (${k.max_teams} teams)`);
          await tx`delete from cmp_entry where comp_category_id = ${k.id} and team_id = ${teamId} and status_code = 'WITHDRAWN'`;
          entryId = (await tx`insert into cmp_entry ${tx({ comp_category_id: k.id, team_id: teamId, registered_by: u.username })} returning id`)[0].id;
          added++;
        }
        await tx`delete from cmp_entry_member where entry_id = ${entryId} and substitute_flag = 'N' and person_id not in ${tx(members)}`;
        for (const m of members) if (!curMembers.includes(m)) {
          await tx`insert into cmp_entry_member (entry_id, person_id) values (${entryId}, ${m}) on conflict do nothing`;
          if (!cur && (await feeFor(tx, u, el.c, k, m, String(entryId)))) fees++;
        }
      }
    });
    return { msg: `Saved: ${added} entry(ies) added${removed ? `, ${removed} withdrawn` : ''}${fees ? ` · fee added for ${fees}` : ''}.${kept.length ? ` Kept (already played): ${kept.join(', ')}.` : ''}` };
  });
}

// ------------------------------------------------------------------ reset / delete
/** Undo the team ownership of every player of the auction (entries no longer play for a team). */
async function releasePlayers(tx: any, a: any, withdrawEntries: boolean) {
  const owned = await tx`select id from cmp_auction_player where auction_id = ${a.id} and status_code in ('SOLD', 'RETAINED')`;
  const persons = (await tx`select person_id, guest_id from cmp_auction_player where auction_id = ${a.id}`) as any[];
  const pids = persons.filter((p) => p.person_id).map((p) => String(p.person_id)), gids = persons.filter((p) => p.guest_id).map((p) => String(p.guest_id));
  let withdrawn = 0;
  if (withdrawEntries) {
    // entries the teams made on their squad pages (not yet played): individual entries playing for a team, and the teams' entries in team categories
    const teams = (await tx`select team_id from cmp_auction_team where auction_id = ${a.id}`).map((r: any) => String(r.team_id));
    const ents = teams.length ? await tx`select e.* from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${a.competition_id} and e.status_code <> 'WITHDRAWN'
      and (e.play_team_id in ${tx(teams)} or e.team_id in ${tx(teams)})` : [];
    for (const e of ents) {
      const [used] = await tx`select 1 from cmp_bout where red_entry_id = ${e.id} or blue_entry_id = ${e.id} union all select 1 from cmp_skill_score where entry_id = ${e.id} limit 1`;
      if (used) continue;
      if (e.fee_demand_id) await cancelDemandIfUnpaid(tx, String(e.fee_demand_id));
      await tx`update cmp_entry set status_code = 'WITHDRAWN' where id = ${e.id}`;
      withdrawn++;
    }
  }
  if (pids.length || gids.length) await tx`update cmp_entry e set play_team_id = null from cmp_comp_category cc where cc.id = e.comp_category_id and cc.competition_id = ${a.competition_id}
    and (e.person_id in ${tx(pids.length ? pids : ['0'])} or e.guest_id in ${tx(gids.length ? gids : ['0'])})`;
  return { owned: owned.length, withdrawn };
}

/** Start the auction again: bids, sales, retentions and the auction's fair play marks are removed; the pool (optionally) stays. */
export async function resetAuction(id: string, fd: FormData) {
  const { u, a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    const o = formObj(fd);
    let r = { owned: 0, withdrawn: 0 };
    await sql.begin(async (tx) => {
      r = await releasePlayers(tx, a, o.withdraw_entries === 'Y');
      await tx`delete from cmp_auction_bid where auction_id = ${id}`;
      await tx`delete from cmp_fairplay where auction_id = ${id}`;
      if (o.keep_pool === 'Y') await tx`update cmp_auction_player set status_code = 'POOL', team_id = null, price = null, sold_at = null, round_no = 1, note = null where auction_id = ${id}`;
      else await tx`delete from cmp_auction_player where auction_id = ${id}`;
      await tx`update cmp_auction_team set acknowledged_at = null, acknowledged_by = null where auction_id = ${id} and ${o.keep_ack === 'Y'} = false`;
      await tx`update cmp_auction set status_code = 'DRAFT', current_player_id = null, round_no = 1, change_seq = change_seq + 1, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    });
    return { msg: `Auction reset to draft: ${r.owned} sale(s) / retention(s) undone, bids and auction fair play marks removed${o.keep_pool === 'Y' ? ', the player pool is kept' : ', the player pool is emptied'}${r.withdrawn ? `, ${r.withdrawn} squad entry(ies) withdrawn` : ''}.` };
  });
}

/** Delete the auction (its pool, bids, teams' owners and fair play marks). */
export async function deleteAuction(id: string, fd: FormData) {
  const { a } = await mine(id);
  await act(backOf(fd, `/auctions/${id}`), async () => {
    const o = formObj(fd);
    if ((o.confirm_name ?? '').trim() !== String(a.name).trim()) throw new Error('Type the auction name exactly to delete it');
    await sql.begin(async (tx) => {
      await releasePlayers(tx, a, o.withdraw_entries === 'Y');
      await tx`update cmp_auction set previous_auction_id = null where previous_auction_id = ${id}`;
      await tx`delete from cmp_auction where id = ${id}`;
    });
    return { to: '/auctions', msg: `Auction ${a.name} deleted.` };
  });
}
