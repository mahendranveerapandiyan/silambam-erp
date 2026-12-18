import 'server-only';
import { sql, type Row } from './db';
import { can, type SessionUser } from './auth';
import { studentScopeSql } from './scope';
import { refOptions } from './dt';
import { lookupOptions } from './lookups';
import { CATEGORY_FIELDS, ruleFails, ruleText, studentFacts, type Rule } from './tournament';
import { todayISO } from './util';

/* A competition: setup steps, who may register whom, eligibility by category rules. */

export const STEPS = ['Details', 'Arenas & Staff', 'Categories', 'Format & Evaluation', 'Fees', 'Dates & Notifications', 'Review & Publish'] as const;

export async function loadCompetition(id: string, enterpriseId: string) {
  const [c] = await sql`select c.*, s.name sport_name, l.name level_name, l.level_no, tt.name tournament_type_name, et.name template_name, et.process_code
    from cmp_competition c join cmp_sport s on s.id = c.sport_id left join cmp_level l on l.id = c.level_id
    left join cmp_tournament_type tt on tt.id = c.tournament_type_id left join cmp_eval_template et on et.id = c.eval_template_id
    where c.id = ${id} and c.enterprise_id = ${enterpriseId}`;
  return c ?? null;
}

/** Categories of a competition with their effective settings (category value, else the competition default). */
export async function compCategories(c: Row) {
  return sql`select cc.*, k.name, k.code, k.competition_type, k.min_teams, k.max_teams, k.min_members, k.max_members,
      coalesce(cc.eval_template_id, ${c.eval_template_id}) template_id, coalesce(cc.tournament_type_id, ${c.tournament_type_id}) type_id,
      coalesce(cc.bye_system, ${c.bye_system}) bye, coalesce(cc.draw_method, ${c.draw_method}) draw, coalesce(cc.fee_amount, ${c.fee_amount}) fee,
      (select name from cmp_eval_template t where t.id = coalesce(cc.eval_template_id, ${c.eval_template_id})) template_name,
      (select process_code from cmp_eval_template t where t.id = coalesce(cc.eval_template_id, ${c.eval_template_id})) process_code,
      (select config from cmp_eval_template t where t.id = coalesce(cc.eval_template_id, ${c.eval_template_id})) template_config,
      (select name from cmp_tournament_type t where t.id = coalesce(cc.tournament_type_id, ${c.tournament_type_id})) type_name,
      (select a.name from cmp_competition_arena ca join cmp_arena a on a.id = ca.arena_id where ca.id = cc.competition_arena_id) arena_name,
      (select count(*) from cmp_entry e where e.comp_category_id = cc.id and e.status_code <> 'WITHDRAWN')::int entries
    from cmp_comp_category cc join cmp_category k on k.id = cc.category_id where cc.competition_id = ${c.id} order by k.name`;
}

/** Names for rule values (gender, grade …). */
export async function ruleNamer(enterpriseId: string) {
  const asOf = todayISO();
  const options: Record<string, { value: string; label: string }[]> = {};
  for (const f of CATEGORY_FIELDS) {
    if (f.lookup) options[f.code] = (await lookupOptions(f.lookup, asOf)).map((o) => ({ value: o.value, label: o.label }));
    if (f.ref) options[f.code] = (await refOptions(f.ref, enterpriseId, asOf)).map((o) => ({ value: String(o.value), label: o.label }));
  }
  return (r: Rule) => ruleText(r, (f, v) => options[f]?.find((o) => o.value === v)?.label ?? v);
}

export const managesAll = (u: SessionUser) => can(u, 'CD_COMPETITION_PRV', 'WRITE');

/** Students the user may register (all for organisers; own classes for incharges) with their facts on the competition date. */
export async function registrableStudents(u: SessionUser, c: Row) {
  const date = c.start_date as string;
  const all = await studentFacts(u.enterpriseId, date);
  if (managesAll(u)) return all;
  const mine = new Set((await sql`select a.person_id from assignment a join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
    where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STUDENT' ${studentScopeSql(u, todayISO())}`).map((r) => String(r.person_id)));
  return all.filter((s) => mine.has(String(s.row.person_id)));
}

/** Can registrations be changed now? (window open, before the cut-off – organisers may always, until the competition starts.) */
export function registrationState(u: SessionUser, c: Row) {
  const today = todayISO();
  // registrations stay open while the competition runs (late entries); closed once it is completed / cancelled
  if (!['PUBLISHED', 'IN_PROGRESS'].includes(c.status_code)) return { open: false, why: c.status_code === 'DRAFT' ? 'The competition is not published yet' : `The competition is ${String(c.status_code).toLowerCase()} – registrations are closed` };
  if (managesAll(u)) return { open: true, why: '' };
  if (c.registration_open && today < c.registration_open) return { open: false, why: `Registrations open on ${c.registration_open}` };
  if (c.registration_close && today > c.registration_close) return { open: false, why: `Registrations closed on ${c.registration_close}` };
  if (c.action_cutoff && today > c.action_cutoff) return { open: false, why: `Changes closed on ${c.action_cutoff}` };
  return { open: true, why: '' };
}

/**
 * Can someone still join this category? Not once it is completed; once its fixtures are made only participants
 * who are evaluated on skills (not in the bracket) can join.
 */
export async function categoryOpen(k: Row) {
  if (k.status_code === 'COMPLETED') return { open: false, fixtures: false, why: `${k.name} is completed` };
  const [b] = await sql`select 1 from cmp_bout where comp_category_id = ${k.id} limit 1`;
  return { open: true, fixtures: !!b, why: b ? `Fixtures of ${k.name} are made – late entries can only compete on skills, not in the bracket` : '' };
}

export function eligible(rules: Rule[], facts: Record<string, string | number | null>, describe: (r: Rule) => string) {
  const why = rules.map((r) => ruleFails(r, facts, describe)).filter(Boolean) as string[];
  return { ok: !why.length, why };
}

/** Users to tell about a published competition: masters (class incharges) and the arena staff; students who can enter (and their parents). */
export async function publishAudience(c: Row) {
  const staff = await sql`select distinct ua.id from user_account ua where ua.enterprise_id = ${c.enterprise_id} and ua.active_flag = 'Y' and (
      exists (select 1 from user_role r where r.user_id = ua.id and r.role_code = 'INCHARGE')
      or ua.person_id in (select s.person_id from cmp_arena_staff s join cmp_competition_arena ca on ca.id = s.competition_arena_id where ca.competition_id = ${c.id}))`;
  return staff.map((r) => String(r.id));
}

/** Users who may open competitions only because they are arena staff: the competitions they are assigned to (null = no limit). */
export async function arenaOnlyCompetitions(u: SessionUser): Promise<Set<string> | null> {
  if (!can(u, 'CD_COMPETITION_ARENA_ONLY')) return null;
  return new Set((await sql`select distinct ca.competition_id from cmp_arena_staff s join cmp_competition_arena ca on ca.id = s.competition_arena_id where s.person_id = ${u.personId ?? '0'}`).map((r) => String(r.competition_id)));
}
/** Not found unless the user may open this competition. */
export async function assertCompetitionAccess(u: SessionUser, competitionId: string) {
  const only = await arenaOnlyCompetitions(u);
  return !only || only.has(String(competitionId));
}
