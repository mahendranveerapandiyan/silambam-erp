import 'server-only';
import { sql, type Row } from './db';
import { can, type SessionUser } from './auth';
import { proposeBye, pairRound } from './tournament';
import { sanitizeConfig, skillMark, skillTotal, carriesSkill, type TemplateConfig } from './cmpConfig';

/*
 * Competition day for one category: stages (from the tournament type), entrants of each stage in order,
 * knockout rounds with byes, round-robin groups with a points table, closing a stage, and the final positions.
 */

export type Stage = { stage_no: number; name: string; format: 'KNOCKOUT' | 'POINTS'; groups_count: number | null; advance_count: number | null };

export async function categoryDay(ccId: string, enterpriseId: string) {
  const [k] = await sql`select cc.*, k.name, k.competition_type, c.name competition_name, c.id competition_id, c.enterprise_id, c.status_code comp_status, c.start_date,
      coalesce(cc.eval_template_id, c.eval_template_id) template_id, coalesce(cc.tournament_type_id, c.tournament_type_id) type_id,
      coalesce(cc.bye_system, c.bye_system) bye, coalesce(cc.draw_method, c.draw_method) draw,
      (select a.id from cmp_competition_arena ca join cmp_arena a on a.id = ca.arena_id where ca.id = cc.competition_arena_id) arena_id,
      (select a.name from cmp_competition_arena ca join cmp_arena a on a.id = ca.arena_id where ca.id = cc.competition_arena_id) arena_name
    from cmp_comp_category cc join cmp_category k on k.id = cc.category_id join cmp_competition c on c.id = cc.competition_id
    where cc.id = ${ccId} and c.enterprise_id = ${enterpriseId}`;
  if (!k) return null;
  const [t] = await sql`select * from cmp_eval_template where id = ${k.template_id}`;
  const [tt] = await sql`select * from cmp_tournament_type where id = ${k.type_id}`;
  const stages = (await sql`select stage_no, name, format, groups_count, advance_count from cmp_tournament_stage where type_id = ${k.type_id} order by stage_no`) as unknown as Stage[];
  const cfg: TemplateConfig | null = t ? sanitizeConfig(t.config, t.process_code) : null;
  return { k, template: t ?? null, cfg, process: (t?.process_code ?? 'SPARRING') as string, type: tt ?? null, stages };
}
export type Day = NonNullable<Awaited<ReturnType<typeof categoryDay>>>;

/** May this user score in this category? Organisers always; otherwise staff of the category's arena with the scoring privilege. */
export async function canScore(u: SessionUser, d: Day) {
  if (can(u, 'CD_COMPETITION_PRV', 'WRITE')) return true;
  if (!can(u, 'CD_COMPETITION_SCORE_PRV', 'WRITE') || !u.personId || !d.k.competition_arena_id) return false;
  const [r] = await sql`select 1 from cmp_arena_staff where competition_arena_id = ${d.k.competition_arena_id} and person_id = ${u.personId}`;
  return !!r;
}

/** Entries with their names (student or team, with members). */
export async function entriesOf(ccId: string) {
  return sql`select e.*, coalesce(a.assignment_number, gu.guest_number) assignment_number, gu.id guest_ref, gs.name guest_school,
      coalesce(t.name, gu.full_name, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.person_id order by effective_start_date desc limit 1)) name,
      t.name team_name, t.colour team_colour, pt.name play_team_name,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.sub_person_id order by effective_start_date desc limit 1) sub_name,
      (select string_agg((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = m.person_id order by effective_start_date desc limit 1), ', ') from cmp_entry_member m where m.entry_id = e.id and m.substitute_flag = 'N') members
    from cmp_entry e left join assignment a on a.person_id = e.person_id and a.assignment_type = 'STUDENT' left join cmp_team t on t.id = e.team_id left join cmp_team pt on pt.id = e.play_team_id
    left join cmp_guest gu on gu.id = e.guest_id left join cmp_school gs on gs.id = gu.school_id
    where e.comp_category_id = ${ccId} and e.status_code <> 'WITHDRAWN' order by e.slot_no nulls last, e.registered_at, e.id`;
}

/** Entrants who fight (sparring): everyone, except those who chose skills only (option based, choose one way). */
export const fights = (d: Day, _e?: Row) => d.process === 'SPARRING' || d.process === 'SKILL_SPARRING' || d.process === 'OPTION';
/** Entrants evaluated on skills. */
export const showsSkill = (d: Day, _e?: Row) => d.process === 'SKILL' || d.process === 'SKILL_SPARRING';

/** Order stage 1 by the draw method: slot numbers, random, registration order. */
function drawOrder(d: Day, list: Row[]) {
  const l = [...list];
  if (d.k.draw === 'RANDOM') { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; }
  if (d.k.draw === 'REGISTRATION') return l.sort((a, b) => +new Date(a.registered_at) - +new Date(b.registered_at) || Number(a.id) - Number(b.id));
  return l.sort((a, b) => (a.slot_no ?? 1e9) - (b.slot_no ?? 1e9) || Number(a.id) - Number(b.id));
}

export async function stageEntrants(ccId: string, stage: number) {
  return sql`select se.*, e.status_code, e.seed_no from cmp_stage_entrant se join cmp_entry e on e.id = se.entry_id where se.comp_category_id = ${ccId} and se.stage_no = ${stage} order by se.group_no nulls first, se.order_no`;
}
export async function boutsOf(ccId: string, stage?: number) {
  return sql`select b.* from cmp_bout b where b.comp_category_id = ${ccId} ${stage ? sql`and b.stage_no = ${stage}` : sql``} order by b.stage_no, b.group_no nulls first, b.round_no, b.bout_no`;
}

/** Start a stage: stage 1 takes the fighting entries in draw order; later stages the qualifiers of the previous one. Points stages are split into groups. */
export async function startStage(d: Day, stageNo: number, qualifiers?: string[]) {
  const st = d.stages.find((s) => s.stage_no === stageNo);
  if (!st) throw new Error('No such stage');
  const ccId = String(d.k.id);
  let ids: string[];
  if (stageNo === 1) {
    const entries = (await entriesOf(ccId)).filter((e) => fights(d, e) && e.status_code === 'REGISTERED');
    if (d.k.draw === 'SLOT' || d.k.draw === 'MANUAL') { const miss = entries.filter((e) => e.slot_no === null); if (miss.length) throw new Error(`Enter the slot number of every participant first (${miss.length} missing)`); }
    // combined process: the individual performances come first – fixtures only once everyone is evaluated
    if (carriesSkill(d.process, d.cfg)) { const left = entries.filter((e) => e.skill_done_flag !== 'Y'); if (left.length) throw new Error(`Evaluate the individual skills of every participant first (${left.length} still to do: ${left.slice(0, 5).map((e) => e.name).join(', ')}${left.length > 5 ? ' …' : ''})`); }
    ids = drawOrder(d, entries).map((e) => String(e.id));
  } else ids = qualifiers ?? [];
  if (ids.length < 2) throw new Error('At least two participants are needed');
  const groups = st.format === 'POINTS' ? Math.max(1, Math.min(st.groups_count ?? 1, Math.floor(ids.length / 2))) : null;
  await sql.begin(async (tx) => {
    await tx`delete from cmp_stage_entrant where comp_category_id = ${ccId} and stage_no = ${stageNo}`;
    await tx`delete from cmp_bout where comp_category_id = ${ccId} and stage_no = ${stageNo}`;
    for (const [i, id] of ids.entries()) {
      // groups: snake order (1,2,3,3,2,1 …) so the best-placed are spread over the groups
      const g = groups ? (Math.floor(i / groups) % 2 === 0 ? i % groups : groups - 1 - (i % groups)) + 1 : null;
      await tx`insert into cmp_stage_entrant (comp_category_id, stage_no, entry_id, order_no, group_no) values (${ccId}, ${stageNo}, ${id}, ${i + 1}, ${g})`;
    }
    if (groups) {
      // round robin in each group (circle method): everyone meets everyone once
      let boutNo = 0;
      for (let g = 1; g <= groups; g++) {
        const mem = ids.filter((_, i) => (Math.floor(i / groups) % 2 === 0 ? i % groups : groups - 1 - (i % groups)) + 1 === g);
        const list: (string | null)[] = mem.length % 2 ? [...mem, null] : [...mem];
        const n = list.length;
        for (let r = 0; r < n - 1; r++) {
          for (let i = 0; i < n / 2; i++) {
            const a = list[i], b = list[n - 1 - i];
            if (a && b) await tx`insert into cmp_bout (comp_category_id, stage_no, round_no, group_no, bout_no, red_entry_id, blue_entry_id, arena_id) values (${ccId}, ${stageNo}, ${r + 1}, ${g}, ${++boutNo}, ${a}, ${b}, ${d.k.arena_id})`;
          }
          list.splice(1, 0, list.pop()!);
        }
      }
    }
    await tx`update cmp_comp_category set current_stage = ${stageNo}, stage_done_flag = 'N', status_code = 'RUNNING' where id = ${ccId}`;
    await tx`update cmp_competition set status_code = 'IN_PROGRESS' where id = ${d.k.competition_id} and status_code = 'PUBLISHED'`;
  });
  return { entrants: ids.length, groups };
}

/** Knockout: the entrants of the next round – the stage's entrants for round 1, then the winners of the last round (bout order). */
export async function nextRoundEntrants(d: Day, stageNo: number) {
  const ccId = String(d.k.id);
  const bouts = await boutsOf(ccId, stageNo);
  if (!bouts.length) return { round: 1, ids: (await stageEntrants(ccId, stageNo)).map((r) => String(r.entry_id)) };
  const last = Math.max(...bouts.map((b) => b.round_no));
  const cur = bouts.filter((b) => b.round_no === last);
  if (cur.some((b) => b.status_code !== 'DONE')) return { round: last, ids: [] as string[], pending: cur.filter((b) => b.status_code !== 'DONE').length };
  return { round: last + 1, ids: cur.filter((b) => b.third_place_flag !== 'Y').map((b) => String(b.winner_entry_id)).filter((x) => x !== 'null') };
}

/** How many should be left when this stage ends (1 in the last stage). */
export const stageTarget = (d: Day, st: Stage) => (st.stage_no === Math.max(...d.stages.map((s) => s.stage_no)) ? 1 : Math.max(1, st.advance_count ?? 1));

/** Make the next knockout round: bye (when odd) by the category's bye system, neighbours fight. */
export async function makeRound(d: Day, stageNo: number, manualBye?: string | null) {
  const st = d.stages.find((s) => s.stage_no === stageNo)!;
  const ccId = String(d.k.id);
  const nx = await nextRoundEntrants(d, stageNo);
  if (nx.pending) throw new Error(`Finish the ${nx.pending} bout(s) of round ${nx.round} first`);
  if (nx.ids.length <= stageTarget(d, st)) throw new Error('This stage is finished – close it to go on');
  const all = await boutsOf(ccId);
  const hadBye = new Set(all.filter((b) => b.bye_flag === 'Y').map((b) => String(b.red_entry_id)));
  const byesSoFar = all.filter((b) => b.bye_flag === 'Y' && b.stage_no === stageNo).length;
  const entrants = nx.ids.map((id) => ({ id }));
  let bye: string | null = null;
  if (entrants.length % 2) {
    if (d.k.bye === 'MANUAL') {
      if (!manualBye || !nx.ids.includes(manualBye)) throw new Error('An odd number are left – choose who gets the bye');
      if (hadBye.has(manualBye)) throw new Error('That participant already had a bye in this category');
      bye = manualBye;
    } else if (d.k.bye === 'TOP_SEED') {
      const seeds = new Map((await sql`select id, seed_no from cmp_entry where id in ${sql(nx.ids)}`).map((r) => [String(r.id), r.seed_no === null ? 1e9 : Number(r.seed_no)]));
      bye = [...nx.ids].filter((x) => !hadBye.has(x)).sort((a, b) => seeds.get(a)! - seeds.get(b)!)[0] ?? nx.ids[0];
    } else bye = proposeBye(entrants, byesSoFar, hadBye);
  }
  const pairs = pairRound(entrants, bye);
  // the final of the last stage: the two losing semi-finalists play for 3rd place (when the tournament type wants it)
  let third: { red: string; blue: string } | null = null;
  const lastStage = stageNo === Math.max(...d.stages.map((x) => x.stage_no));
  if (lastStage && nx.ids.length === 2 && d.type?.third_place_flag !== 'N') {
    const semis = all.filter((b) => b.stage_no === stageNo && b.round_no === nx.round - 1 && b.bye_flag !== 'Y' && b.third_place_flag !== 'Y');
    if (semis.length === 2) {
      const losers = semis.map((b) => String(String(b.winner_entry_id) === String(b.red_entry_id) ? b.blue_entry_id : b.red_entry_id));
      if (losers.every((x) => x && x !== 'null')) third = { red: losers[0], blue: losers[1] };
    }
  }
  await sql.begin(async (tx) => {
    if (third) await tx`insert into cmp_bout (comp_category_id, stage_no, round_no, bout_no, red_entry_id, blue_entry_id, arena_id, third_place_flag)
      values (${ccId}, ${stageNo}, ${nx.round}, ${pairs.length + 1}, ${third.red}, ${third.blue}, ${d.k.arena_id}, 'Y')`;
    for (const [i, p] of pairs.entries()) {
      if (!p.blue) await tx`insert into cmp_bout (comp_category_id, stage_no, round_no, bout_no, red_entry_id, bye_flag, status_code, winner_entry_id, arena_id)
        values (${ccId}, ${stageNo}, ${nx.round}, ${i + 1}, ${p.red.id}, 'Y', 'DONE', ${p.red.id}, ${d.k.arena_id})`;
      else await tx`insert into cmp_bout (comp_category_id, stage_no, round_no, bout_no, red_entry_id, blue_entry_id, arena_id) values (${ccId}, ${stageNo}, ${nx.round}, ${i + 1}, ${p.red.id}, ${p.blue.id}, ${d.k.arena_id})`;
    }
  });
  return { round: nx.round, bouts: pairs.filter((p) => p.blue).length + (third ? 1 : 0), bye, third: !!third };
}

/** Points table of a group: played, won, drawn, lost, points, score for / against. */
export async function standings(d: Day, stageNo: number) {
  const ccId = String(d.k.id);
  const ents = await stageEntrants(ccId, stageNo);
  const bouts = (await boutsOf(ccId, stageNo)).filter((b) => b.status_code === 'DONE');
  const pw = Number(d.type?.points_win ?? 3), pd = Number(d.type?.points_draw ?? 1), pl = Number(d.type?.points_loss ?? 0);
  const rows = ents.map((e) => {
    const id = String(e.entry_id);
    const mine = bouts.filter((b) => String(b.red_entry_id) === id || String(b.blue_entry_id) === id);
    const won = mine.filter((b) => String(b.winner_entry_id) === id).length, drawn = mine.filter((b) => b.draw_flag === 'Y').length, lost = mine.length - won - drawn;
    const sf = mine.reduce((t, b) => t + Number(String(b.red_entry_id) === id ? b.red_total ?? 0 : b.blue_total ?? 0), 0);
    const sa = mine.reduce((t, b) => t + Number(String(b.red_entry_id) === id ? b.blue_total ?? 0 : b.red_total ?? 0), 0);
    return { entry_id: id, group_no: e.group_no as number, order_no: e.order_no as number, played: mine.length, won, drawn, lost, points: won * pw + drawn * pd + lost * pl, sf, sa, diff: sf - sa };
  });
  return rows.sort((a, b) => a.group_no - b.group_no || b.points - a.points || b.diff - a.diff || b.sf - a.sf || a.order_no - b.order_no);
}

/** Close the current stage: work out who goes through, start the next stage – or finish the category with its positions. */
export async function closeStage(d: Day) {
  const ccId = String(d.k.id);
  const stageNo = Number(d.k.current_stage);
  const st = d.stages.find((s) => s.stage_no === stageNo)!;
  const bouts = await boutsOf(ccId, stageNo);
  if (!bouts.length) throw new Error('This stage has no bouts yet');
  if (bouts.some((b) => b.status_code !== 'DONE')) throw new Error('Some bouts of this stage are not scored yet');
  const last = stageNo === Math.max(...d.stages.map((s) => s.stage_no));
  let qualifiers: string[];
  if (st.format === 'POINTS') {
    const table = await standings(d, stageNo);
    const groups = [...new Set(table.map((r) => r.group_no))];
    const want = last ? table.length : Math.min(st.advance_count ?? 1, table.length);
    // best of each group in turn: 1st of every group, then 2nd of every group …
    qualifiers = [];
    for (let pos = 0; qualifiers.length < want; pos++) {
      let any = false;
      for (const g of groups) { const r = table.filter((x) => x.group_no === g)[pos]; if (r && qualifiers.length < want) { qualifiers.push(r.entry_id); any = true; } }
      if (!any) break;
    }
  } else {
    const nx = await nextRoundEntrants(d, stageNo);
    if (nx.ids.length > stageTarget(d, st)) throw new Error('More rounds are needed before this stage ends');
    qualifiers = nx.ids;
  }
  if (!last) {
    await sql`update cmp_entry set status_code = 'ELIMINATED' where id in (select entry_id from cmp_stage_entrant where comp_category_id = ${ccId} and stage_no = ${stageNo})
      and id not in ${sql(qualifiers.length ? qualifiers : ['0'])} and status_code = 'REGISTERED'`;
    await startStage(d, stageNo + 1, qualifiers);
    return { next: stageNo + 1, qualifiers: qualifiers.length };
  }
  await finishCategory(d);
  return { next: null, qualifiers: 0 };
}

/** Positions: knockout – champion, runner-up, 3rd / 4th from the 3rd place match (else the losing semi-finalists share 3rd); points – the table; skills – by skill score. */
export async function finishCategory(d: Day) {
  const ccId = String(d.k.id);
  const pos = new Map<string, number>();
  const stageNo = Number(d.k.current_stage);
  const st = d.stages.find((s) => s.stage_no === stageNo);
  const bouts = (await boutsOf(ccId, stageNo)).filter((b) => b.bye_flag !== 'Y');
  if (bouts.length && st?.format === 'POINTS') {
    (await standings(d, stageNo)).forEach((r, i) => pos.set(r.entry_id, i + 1));
  } else if (bouts.length) {
    const lastRound = Math.max(...bouts.map((b) => b.round_no));
    const final = bouts.filter((b) => b.round_no === lastRound && b.third_place_flag !== 'Y');
    for (const f of final) { pos.set(String(f.winner_entry_id), 1); pos.set(String(String(f.winner_entry_id) === String(f.red_entry_id) ? f.blue_entry_id : f.red_entry_id), 2); }
    // 3rd place match: its winner 3rd, the loser 4th
    for (const t of bouts.filter((b) => b.round_no === lastRound && b.third_place_flag === 'Y' && b.winner_entry_id)) {
      pos.set(String(t.winner_entry_id), 3); pos.set(String(String(t.winner_entry_id) === String(t.red_entry_id) ? t.blue_entry_id : t.red_entry_id), 4);
    }
    for (const b of bouts.filter((x) => x.round_no === lastRound - 1)) { const loser = String(b.winner_entry_id) === String(b.red_entry_id) ? b.blue_entry_id : b.red_entry_id; if (loser && !pos.has(String(loser))) pos.set(String(loser), 3); }
  }
  // skill-only entrants (skill process, or option based – skills chosen) ranked by their skill score
  const skillOnly = (await entriesOf(ccId)).filter((e) => showsSkill(d, e) && !fights(d, e) && e.skill_score !== null).sort((a, b) => Number(b.skill_score) - Number(a.skill_score));
  skillOnly.forEach((e, i) => pos.set(String(e.id), i + 1));
  await sql.begin(async (tx) => {
    for (const [id, p] of pos) await tx`update cmp_entry set final_position = ${p} where id = ${id}`;
    await tx`update cmp_comp_category set status_code = 'COMPLETED', stage_done_flag = 'Y' where id = ${ccId}`;
    const [left] = await tx`select count(*)::int n from cmp_comp_category where competition_id = ${d.k.competition_id} and status_code <> 'COMPLETED'`;
    if (!left.n) await tx`update cmp_competition set status_code = 'COMPLETED' where id = ${d.k.competition_id}`;
  });
  return pos.size;
}

/** Each participant's mark per skill (from the saved section scores), for the lists and the score sheet. */
export async function skillMarks(d: Day, entryIds: string[]) {
  const out = new Map<string, Record<string, number | null>>();
  if (!d.cfg || !entryIds.length) return out;
  const rows = await sql`select entry_id, skill_key, section_key, score, negative from cmp_skill_score where entry_id in ${sql(entryIds)}`;
  for (const id of entryIds) {
    const mine = rows.filter((r) => String(r.entry_id) === id);
    const m: Record<string, number | null> = {};
    for (const s of d.cfg.skills) {
      const got = mine.filter((r) => r.skill_key === s.key);
      if (!got.length) continue;
      const scores = Object.fromEntries(got.filter((r) => r.section_key !== '_neg').map((r) => [r.section_key, r.score === null ? null : Number(r.score)]));
      const neg = got.find((r) => r.section_key === '_neg')?.negative;
      m[s.key] = skillMark(s, scores, neg === null || neg === undefined ? 0 : Number(neg));
    }
    out.set(id, m);
  }
  return out;
}

/** Stored skill scores worked out again with the current scoring (after a change to how a skill's mark is calculated). */
export async function refreshSkillScores(d: Day) {
  if (!d.cfg || d.k.status_code === 'COMPLETED') return;
  const ents = await sql`select id, skills, skill_score from cmp_entry where comp_category_id = ${d.k.id} and skill_done_flag = 'Y' and status_code <> 'WITHDRAWN'`;
  if (!ents.length) return;
  const marks = await skillMarks(d, ents.map((e) => String(e.id)));
  for (const e of ents) {
    const m = marks.get(String(e.id)) ?? {};
    const keys = d.cfg.skills.filter((s) => !e.skills?.length || e.skills.includes(s.key)).map((s) => s.key);
    const vals = keys.map((k) => m[k]);
    if (vals.some((v) => v === null || v === undefined)) continue;
    const total = skillTotal(d.cfg, vals as number[]);
    if (total !== null && Number(e.skill_score) !== total) await sql`update cmp_entry set skill_score = ${total} where id = ${e.id}`;
  }
}
