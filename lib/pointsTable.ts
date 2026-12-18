import 'server-only';
import { sql } from './db';
import { compCategories } from './cmpCompetition';

/*
 * Team points table of a whole competition (every category counts, not one):
 *   Total = Winning points + Fair play points
 *   Winning points: per bout won / drawn / lost by a player (or a team entry) of the team; optional points for
 *     places in skill-only categories.
 *   Fair play: + per player per full match (up to N times per player), − per match a player plays beyond the
 *     limit (semi-finals / finals left out), the auction marks, and conduct / manual marks.
 *   Ties: net average ((points scored − points conceded) ÷ matches played), then the other tie-breaks in order.
 * A player belongs to a team through the auction (entry.play_team_id) or a team entry (entry.team_id).
 * Everything is set per competition (points_config).
 */

export type TieBreak = 'NET_AVG' | 'WINS' | 'FAIRPLAY' | 'SCORED' | 'FEWER_NEGATIVE';
export const TIE_BREAKS: [TieBreak, string][] = [
  ['NET_AVG', 'Net average'], ['WINS', 'More wins'], ['FAIRPLAY', 'More fair play points'], ['SCORED', 'More points scored'], ['FEWER_NEGATIVE', 'Fewer negative fair play points'],
];

export type PointsConfig = {
  win: number; draw: number; loss: number; bye_win: boolean;
  placement: { first: number; second: number; third: number };
  participation: { points: number; max_per_player: number };
  overplay: { max_matches: number | null; penalty: number; exclude_last_rounds: number };
  auction_marks: boolean;
  conduct_default: number;
  net_average: 'PER_MATCH' | 'DIFFERENCE';
  tie_breaks: TieBreak[];
  categories: string[]; // empty = all
};

export const DEFAULT_POINTS: PointsConfig = {
  win: 1, draw: 0, loss: 0, bye_win: false, placement: { first: 0, second: 0, third: 0 },
  participation: { points: 0.2, max_per_player: 2 }, overplay: { max_matches: 8, penalty: -0.2, exclude_last_rounds: 2 },
  auction_marks: true, conduct_default: -1, net_average: 'PER_MATCH', tie_breaks: ['NET_AVG', 'WINS', 'FAIRPLAY'], categories: [],
};

const n = (v: unknown, d: number) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export function pointsConfig(raw: any): PointsConfig {
  const r = raw ?? {};
  const d = DEFAULT_POINTS;
  const tb = Array.isArray(r.tie_breaks) ? r.tie_breaks.filter((x: string) => TIE_BREAKS.some(([k]) => k === x)) : d.tie_breaks;
  return {
    win: n(r.win, d.win), draw: n(r.draw, d.draw), loss: n(r.loss, d.loss), bye_win: !!r.bye_win,
    placement: { first: n(r.placement?.first, 0), second: n(r.placement?.second, 0), third: n(r.placement?.third, 0) },
    participation: { points: n(r.participation?.points, d.participation.points), max_per_player: Math.max(0, Math.floor(n(r.participation?.max_per_player, d.participation.max_per_player))) },
    overplay: { max_matches: r.overplay?.max_matches === null || r.overplay?.max_matches === '' ? null : n(r.overplay?.max_matches, d.overplay.max_matches!),
      penalty: n(r.overplay?.penalty, d.overplay.penalty), exclude_last_rounds: Math.max(0, Math.floor(n(r.overplay?.exclude_last_rounds, d.overplay.exclude_last_rounds))) },
    auction_marks: r.auction_marks === undefined ? d.auction_marks : !!r.auction_marks,
    conduct_default: n(r.conduct_default, d.conduct_default),
    net_average: r.net_average === 'DIFFERENCE' ? 'DIFFERENCE' : 'PER_MATCH',
    tie_breaks: [...new Set(tb as TieBreak[])],
    categories: Array.isArray(r.categories) ? r.categories.map(String) : [],
  };
}

export type TeamRow = {
  team_id: string; name: string; colour: string | null; logo: boolean;
  played: number; won: number; drawn: number; lost: number; win_points: number;
  fp_plus: number; fp_minus: number; fairplay: number; total: number;
  scored: number; conceded: number; net: number; position: number;
  ledger: { points: number; reason: string; source: string; id?: string }[];
};

/** The points table of a competition. */
export async function pointsTable(c: Record<string, any>) {
  const cfg = pointsConfig(c.points_config);
  const cats = (await compCategories(c)).filter((k) => !cfg.categories.length || cfg.categories.includes(String(k.id)));
  const teams = await sql`select t.id, t.name, t.colour, t.logo_data is not null logo from cmp_team t
    where t.id in (select team_id from cmp_competition_team where competition_id = ${c.id}
      union select play_team_id from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${c.id} and play_team_id is not null
      union select team_id from cmp_fairplay where competition_id = ${c.id}) order by t.name`;
  const rows = new Map<string, TeamRow>(teams.map((t) => [String(t.id), { team_id: String(t.id), name: t.name, colour: t.colour, logo: t.logo, played: 0, won: 0, drawn: 0, lost: 0, win_points: 0,
    fp_plus: 0, fp_minus: 0, fairplay: 0, total: 0, scored: 0, conceded: 0, net: 0, position: 0, ledger: [] }]));
  const catIds = cats.map((k) => String(k.id));
  if (!catIds.length) return { cfg, rows: [] as TeamRow[], cats };

  // entries: their team and their players
  const ents = new Map((await sql`select e.id, e.comp_category_id, coalesce(e.team_id, e.play_team_id) team, e.team_id is not null team_entry, e.person_id, e.guest_id, e.final_position,
      (select coalesce(json_agg(m.person_id), '[]') from cmp_entry_member m where m.entry_id = e.id and m.substitute_flag = 'N') members,
      coalesce(e.team_id is null and e.person_id is null, false) is_guest,
      coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.person_id order by effective_start_date desc limit 1), (select full_name from cmp_guest g where g.id = e.guest_id)) name
    from cmp_entry e where e.comp_category_id in ${sql(catIds)} and e.status_code <> 'WITHDRAWN'`).map((e) => [String(e.id), e]));
  const playersOf = (e: any): string[] => e.team_entry ? (e.members as (string | number)[]).map((p) => `p${p}`) : e.person_id ? [`p${e.person_id}`] : e.guest_id ? [`g${e.guest_id}`] : [];
  const nameOf = new Map<string, string>();
  for (const e of ents.values()) if (!e.team_entry) nameOf.set(playersOf(e)[0], e.name);

  // the last rounds of a knockout final stage (semi-final, final) do not count for the match limit
  const excluded = new Set<string>();
  if (cfg.overplay.exclude_last_rounds > 0) {
    for (const k of cats) {
      const [st] = await sql`select ts.stage_no, ts.format from cmp_tournament_stage ts where ts.type_id = ${k.type_id} order by ts.stage_no desc limit 1`;
      const stage = st?.stage_no ?? 1;
      if (st && st.format !== 'KNOCKOUT') continue;
      const [{ cnt }] = await sql`select count(*)::int cnt from cmp_stage_entrant where comp_category_id = ${k.id} and stage_no = ${stage}`;
      if (cnt < 2) continue;
      const rounds = Math.ceil(Math.log2(cnt));
      for (const b of await sql`select id from cmp_bout where comp_category_id = ${k.id} and stage_no = ${stage} and round_no > ${rounds - cfg.overplay.exclude_last_rounds}`) excluded.add(String(b.id));
    }
  }

  const bouts = await sql`select * from cmp_bout where comp_category_id in ${sql(catIds)} and status_code = 'DONE' order by comp_category_id, stage_no, round_no, bout_no`;
  // Super Sub cards: the player who came in played the bout (and gets the full-match credit)
  const subs = new Map((await sql`select s.bout_id, s.side, s.out_person_id, s.out_guest_id, s.in_person_id, s.in_guest_id,
      coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = s.in_person_id order by effective_start_date desc limit 1), (select full_name from cmp_guest g where g.id = s.in_guest_id)) in_name
    from cmp_super_sub s where s.comp_category_id in ${sql(catIds)}`).map((x) => [`${x.bout_id}|${x.side}`, x]));
  const fullMatches = new Map<string, { team: string; count: number; limited: number }>();
  for (const b of bouts) {
    const sides = [[b.red_entry_id, b.blue_entry_id, b.red_total, b.blue_total], [b.blue_entry_id, b.red_entry_id, b.blue_total, b.red_total]] as const;
    if (b.bye_flag === 'Y') {
      const e = ents.get(String(b.red_entry_id ?? b.blue_entry_id));
      const r = e?.team ? rows.get(String(e.team)) : null;
      if (r && cfg.bye_win) { r.won++; r.win_points += cfg.win; }
      continue;
    }
    for (const [me, opp, mine, theirs] of sides) {
      const e = ents.get(String(me));
      if (!e) continue;
      const r = e.team ? rows.get(String(e.team)) : null;
      if (r) {
        r.played++;
        r.scored += Number(mine ?? 0); r.conceded += Number(theirs ?? 0);
        if (b.draw_flag === 'Y') { r.drawn++; r.win_points += cfg.draw; }
        else if (String(b.winner_entry_id) === String(me)) { r.won++; r.win_points += cfg.win; }
        else { r.lost++; r.win_points += cfg.loss; }
      }
      // a player who played the bout through (not disqualified) – substituted players do not count
      if (String(b.disqualified_entry_id ?? '') === String(me) || !e.team) continue;
      const ss = subs.get(`${b.id}|${String(me) === String(b.red_entry_id) ? 'RED' : 'BLUE'}`);
      const players = playersOf(e).map((p) => {
        if (!ss || p !== (ss.out_person_id ? `p${ss.out_person_id}` : `g${ss.out_guest_id}`)) return p;
        const inKey = ss.in_person_id ? `p${ss.in_person_id}` : `g${ss.in_guest_id}`;
        if (!nameOf.has(inKey)) nameOf.set(inKey, ss.in_name);
        return inKey;
      });
      for (const p of players) {
        const f = fullMatches.get(p) ?? { team: String(e.team), count: 0, limited: 0 };
        f.count++;
        if (!excluded.has(String(b.id))) f.limited++;
        fullMatches.set(p, f);
      }
      void opp;
    }
  }
  // places in skill-only categories
  const placePts = [0, cfg.placement.first, cfg.placement.second, cfg.placement.third];
  if (placePts.some((x) => x)) {
    for (const k of cats) {
      if (bouts.some((b) => String(b.comp_category_id) === String(k.id))) continue;
      for (const e of [...ents.values()].filter((x) => String(x.comp_category_id) === String(k.id) && x.final_position && x.final_position <= 3 && x.team)) {
        const r = rows.get(String(e.team));
        if (r && placePts[e.final_position]) { r.win_points += placePts[e.final_position]; r.ledger.push({ points: placePts[e.final_position], reason: `${['', '1st', '2nd', '3rd'][e.final_position]} place – ${k.name} (${e.name})`, source: 'PLACE' }); }
      }
    }
  }
  // fair play from the matches
  for (const [p, f] of fullMatches) {
    const r = rows.get(f.team);
    if (!r) continue;
    const plus = Math.min(f.count, cfg.participation.max_per_player) * cfg.participation.points;
    if (plus) { r.fp_plus += plus; r.ledger.push({ points: round(plus), reason: `${nameOf.get(p) ?? 'Player'} played ${f.count} full match(es)`, source: 'PARTICIPATION' }); }
    if (cfg.overplay.max_matches !== null && f.limited > cfg.overplay.max_matches) {
      const minus = (f.limited - cfg.overplay.max_matches) * cfg.overplay.penalty;
      r.fp_minus += minus; r.ledger.push({ points: round(minus), reason: `${nameOf.get(p) ?? 'Player'} played ${f.limited} matches (limit ${cfg.overplay.max_matches})`, source: 'OVERPLAY' });
    }
  }
  // auction and conduct marks
  for (const m of await sql`select * from cmp_fairplay where competition_id = ${c.id} order by creation_date`) {
    if (!cfg.auction_marks && String(m.source_code).startsWith('AUCTION')) continue;
    const r = rows.get(String(m.team_id));
    if (!r) continue;
    const v = Number(m.points);
    if (v >= 0) r.fp_plus += v; else r.fp_minus += v;
    r.ledger.push({ points: v, reason: m.reason, source: m.source_code, id: String(m.id) });
  }
  const list = [...rows.values()].map((r) => {
    r.fairplay = round(r.fp_plus + r.fp_minus); r.fp_plus = round(r.fp_plus); r.fp_minus = round(r.fp_minus);
    r.win_points = round(r.win_points); r.total = round(r.win_points + r.fairplay);
    r.net = r.played ? round((r.scored - r.conceded) / (cfg.net_average === 'PER_MATCH' ? r.played : 1), 3) : 0;
    return r;
  });
  const key = (r: TeamRow, t: TieBreak) => (t === 'NET_AVG' ? r.net : t === 'WINS' ? r.won : t === 'FAIRPLAY' ? r.fairplay : t === 'SCORED' ? r.scored : r.fp_minus);
  list.sort((a, b) => b.total - a.total || cfg.tie_breaks.reduce((acc, t) => acc || key(b, t) - key(a, t), 0) || a.name.localeCompare(b.name));
  list.forEach((r, i) => {
    const prev = list[i - 1];
    r.position = prev && prev.total === r.total && cfg.tie_breaks.every((t) => key(prev, t) === key(r, t)) ? prev.position : i + 1;
  });
  return { cfg, rows: list, cats };
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
