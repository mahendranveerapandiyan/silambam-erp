import 'server-only';
import { sql } from './db';

/*
 * Team match rules of a competition (Points Table › Super Sub & Review):
 *  Super Sub card – a team may change the player of a bout after the competing method is chosen, a limited
 *    number of times per category (rulebook: one per category). The new player plays the bout; the result
 *    still belongs to the team, and the new player gets the full-match fair play credit.
 *  Review – a team may ask the referee to look again at a decision in a stick fight bout, a limited number of
 *    times per match (rulebook: one). Optionally an upheld review is kept (not counted).
 */
export type MatchRules = {
  super_sub: { enabled: boolean; per_category: number };
  review: { enabled: boolean; per_match: number; keep_if_upheld: boolean; processes: string[] };
};
export const REVIEW_PROCESSES: [string, string][] = [['SPARRING', 'Sparring (stick fight)'], ['SKILL_SPARRING', 'Individual + sparring'], ['OPTION', 'Option based']];

export function matchRules(raw: any): MatchRules {
  const r = raw ?? {};
  const n = (v: unknown, d: number) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Math.max(0, Math.floor(Number(v))));
  return {
    super_sub: { enabled: r.super_sub?.enabled === undefined ? true : !!r.super_sub.enabled, per_category: n(r.super_sub?.per_category, 1) },
    review: { enabled: r.review?.enabled === undefined ? true : !!r.review.enabled, per_match: n(r.review?.per_match, 1), keep_if_upheld: !!r.review?.keep_if_upheld,
      processes: Array.isArray(r.review?.processes) ? r.review.processes.filter((p: string) => REVIEW_PROCESSES.some(([k]) => k === p)) : ['SPARRING', 'SKILL_SPARRING', 'OPTION'] },
  };
}

const nameSql = (p: string, g: string | null) => sql`coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = ${sql(p)} order by effective_start_date desc limit 1), ${g ? sql`(select full_name from cmp_guest y where y.id = ${sql(g)})` : sql`null`})`;

/** Everything the bout page needs for one side: team, players on the side, possible substitutes, cards used, reviews. */
export async function sideInfo(b: Record<string, any>, side: 'RED' | 'BLUE', rules: MatchRules) {
  const entryId = side === 'RED' ? b.red_entry_id : b.blue_entry_id;
  const [e] = entryId ? await sql`select e.*, coalesce(e.team_id, e.play_team_id) team, t.name team_name from cmp_entry e left join cmp_team t on t.id = coalesce(e.team_id, e.play_team_id) where e.id = ${entryId}` : [];
  if (!e) return null;
  const [sub] = await sql`select s.*, ${nameSql('s.in_person_id', 's.in_guest_id')} in_name, ${nameSql('s.out_person_id', 's.out_guest_id')} out_name from cmp_super_sub s where s.bout_id = ${b.id} and s.side = ${side}`;
  const used = e.team ? (await sql`select count(*)::int n from cmp_super_sub where comp_category_id = ${b.comp_category_id} and team_id = ${e.team}`)[0].n : 0;
  // the players on the side, and who can come in
  let outs: { key: string; name: string }[] = [], ins: { key: string; name: string }[] = [];
  if (e.team_id) {
    outs = (await sql`select m.person_id, ${nameSql('m.person_id', null)} name from cmp_entry_member m where m.entry_id = ${e.id} and m.substitute_flag = 'N'`).map((r) => ({ key: `p${r.person_id}`, name: r.name }));
    ins = (await sql`select x.person_id, ${nameSql('x.person_id', null)} name from (select person_id from cmp_entry_member where entry_id = ${e.id} and substitute_flag = 'Y' union select sub_person_id from cmp_entry where id = ${e.id} and sub_person_id is not null) x`).map((r) => ({ key: `p${r.person_id}`, name: r.name }));
  } else if (e.team) {
    outs = [{ key: e.person_id ? `p${e.person_id}` : `g${e.guest_id}`, name: (await sql`select coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = ${e.person_id} order by effective_start_date desc limit 1), (select full_name from cmp_guest y where y.id = ${e.guest_id})) n`)[0]?.n }];
    ins = (await sql`select e.person_id, e.guest_id, ${nameSql('e.person_id', 'e.guest_id')} name, k.name category, e.comp_category_id = ${b.comp_category_id} same
        from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id join cmp_category k on k.id = cc.category_id
        where cc.competition_id = (select competition_id from cmp_comp_category where id = ${b.comp_category_id}) and e.play_team_id = ${e.team} and e.id <> ${e.id} and e.status_code <> 'WITHDRAWN'
        order by same desc, name`).map((r) => ({ key: r.person_id ? `p${r.person_id}` : `g${r.guest_id}`, name: r.same ? r.name : `${r.name} (${r.category})` }));
  }
  const reviews = await sql`select * from cmp_bout_review where bout_id = ${b.id} and side = ${side} order by id`;
  const counted = reviews.filter((r) => !(rules.review.keep_if_upheld && r.outcome_code === 'UPHELD')).length;
  return { entry: e, team: e.team ? String(e.team) : null, teamName: e.team_name as string | null, sub, used, left: Math.max(0, rules.super_sub.per_category - used), outs, ins, reviews, reviewsLeft: Math.max(0, rules.review.per_match - counted) };
}
