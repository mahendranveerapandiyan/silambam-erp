'use server';
import { sql } from '@/lib/db';
import { requirePriv, requireUser, can } from '@/lib/auth';
import { loadCompetition, compCategories, registrableStudents, registrationState, categoryOpen, eligible, ruleNamer } from '@/lib/cmpCompetition';
import { feeFor, notifyRegistered } from '@/lib/cmpRegister';
import type { Rule } from '@/lib/tournament';
import { act, backOf, formObj } from '@/lib/util';
import { notify } from '@/lib/notifications';
import { loadAuction, auctionConfig, fillPool, syncPlayTeam, closeAuction, teamBalances } from '@/lib/auction';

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
    for (const k of await sql`select cc.id, k.name from cmp_comp_category cc join cmp_category k on k.id = cc.category_id where cc.competition_id = ${c.id} and k.competition_type <> 'TEAM'`) {
      const young = /(below|under|u)[\s-]*(10|ten)\b/i.test(k.name);
      await sql`insert into cmp_auction_category ${sql({ auction_id: a.id, comp_category_id: k.id, base_state: young ? 200 : 300, base_normal: young ? 100 : 200 })}`;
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
      const v = { base_state: num(o[`bs_${kid}`]) ?? 300, base_normal: num(o[`bn_${kid}`]) ?? 200, mandatory_flag: o[`m_${kid}`] === 'Y' ? 'Y' : 'N' };
      if (v.base_state < 0 || v.base_normal < 0) throw new Error('Base credits must be 0 or more');
      await sql`insert into cmp_auction_category ${sql({ auction_id: id, comp_category_id: kid, ...v })} on conflict (auction_id, comp_category_id) do update set base_state = excluded.base_state, base_normal = excluded.base_normal, mandatory_flag = excluded.mandatory_flag`;
      // players still in the pool follow the new base credit
      await sql`update cmp_auction_player set base_credit = case when state_flag = 'Y' then ${v.base_state}::numeric else ${v.base_normal}::numeric end where auction_id = ${id} and comp_category_id = ${kid} and status_code in ('POOL', 'UNSOLD')`;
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
      const state = o[`state_${pid}`] === 'Y' ? 'Y' : 'N';
      const k = cats.get(String(p.comp_category_id));
      let base = num(o[`base_${pid}`]);
      if (state !== p.state_flag || base === null) base = Number(state === 'Y' ? k?.base_state : k?.base_normal);
      await sql`update cmp_auction_player set state_flag = ${state}, base_credit = ${base}, order_no = ${num(o[`order_${pid}`]) ?? p.order_no} where id = ${pid}`;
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
    if (!admin && !can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE')) throw new Error('You cannot register players');
    const a = await loadAuction(id, u.enterpriseId);
    if (!a) throw new Error('Auction not found');
    if (a.status_code === 'CLOSED') throw new Error('The auction is closed');
    if (!admin && a.status_code !== 'DRAFT') throw new Error('The auction has started – ask the auctioneer to add players');
    const c = await loadCompetition(String(a.competition_id), u.enterpriseId);
    if (!c) throw new Error('Competition not found');
    // picks: pick_<category> = p<person> (student) or g<guest> (a guest already entered in the category – admins)
    const picks: { ccId: string; key: string }[] = [];
    for (const [k, v] of fd.entries()) { const m = k.match(/^pick_(\d+)$/); if (m && typeof v === 'string' && /^[pg]\d+$/.test(v)) picks.push({ ccId: m[1], key: v }); }
    if (!picks.length) throw new Error('Tick the players to send to the pool');
    const twice = picks.find((p, i) => picks.findIndex((x) => x.key === p.key) !== i);
    if (twice) throw new Error('A player is ticked in two categories – tick one category per player');
    const o = formObj(fd);
    const cats = (await compCategories(c)).filter((k) => k.competition_type !== 'TEAM');
    const acs = new Map((await sql`select * from cmp_auction_category where auction_id = ${id}`).map((r) => [String(r.comp_category_id), r]));
    const pool = new Map((await registrableStudents(u, c)).map((s) => [String(s.row.person_id), s]));
    const describe = await ruleNamer(u.enterpriseId);
    const st = registrationState(u, c);
    let n = 0, fees = 0;
    const regs: { pid: string; name: string; k: any }[] = [];
    await sql.begin(async (tx) => {
      const [{ mx }] = await tx`select coalesce(max(order_no), 0)::int mx from cmp_auction_player where auction_id = ${id}`;
      let order = mx;
      for (const { ccId, key } of picks) {
        const k = cats.find((x) => String(x.id) === ccId && acs.has(String(x.id)));
        if (!k) throw new Error('That category is not in the auction');
        const ac = acs.get(String(k.id))!;
        const state = o[`state_${ccId}_${key}`] === 'Y' ? 'Y' : 'N';
        const row = { auction_id: id, comp_category_id: k.id, state_flag: state, base_credit: state === 'Y' ? ac.base_state : ac.base_normal, note: `Sent to the pool by ${u.displayName}` };
        if (key.startsWith('g')) {
          if (!admin) throw new Error('Only admins send guest participants to the pool');
          const gid = key.slice(1);
          const [en] = await tx`select 1 from cmp_entry where comp_category_id = ${k.id} and guest_id = ${gid} and status_code <> 'WITHDRAWN'`;
          if (!en) throw new Error('The guest is not entered in that category');
          const r = await tx`insert into cmp_auction_player ${tx({ ...row, guest_id: gid, order_no: order + 1 })} on conflict do nothing returning id`;
          if (r.length) { order++; n++; }
          continue;
        }
        const pid = key.slice(1);
        const s = pool.get(pid);
        if (!s) throw new Error('You can register only your own students');
        const rules = (await tx`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
        const e = eligible(rules, s.facts, describe);
        if (!e.ok) throw new Error(`${s.row.full_name} cannot enter ${k.name}: ${e.why.join('; ')}`);
        const [inPool] = await tx`select 1 from cmp_auction_player where auction_id = ${id} and person_id = ${pid}`;
        if (inPool) continue;
        const [entry] = await tx`select id from cmp_entry where comp_category_id = ${k.id} and person_id = ${pid} and status_code <> 'WITHDRAWN'`;
        if (!entry) {
          if (!st.open) throw new Error(`${s.row.full_name}: ${st.why}`);
          const cs = await categoryOpen(k);
          if (!cs.open || cs.fixtures) throw new Error(`${k.name}: ${cs.why}`);
          await tx`delete from cmp_entry where comp_category_id = ${k.id} and person_id = ${pid} and status_code = 'WITHDRAWN'`;
          const [en] = await tx`insert into cmp_entry (comp_category_id, person_id, registered_by) values (${k.id}, ${pid}, ${u.username}) returning id`;
          if (await feeFor(tx, u, c, k, pid, String(en.id))) fees++;
          regs.push({ pid, name: s.row.full_name, k });
        }
        await tx`insert into cmp_auction_player ${tx({ ...row, person_id: pid, order_no: ++order })}`;
        n++;
      }
      await tx`update cmp_auction set change_seq = change_seq + 1 where id = ${id}`;
    });
    for (const r of regs) await notifyRegistered(u, c, r.k, r.pid, r.name);
    return { msg: `${n} player(s) added to the auction pool${regs.length ? ` (${regs.length} new competition registration(s))` : ''}${fees ? ` · competition fee added for ${fees}` : ''}.` };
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
