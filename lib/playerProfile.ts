import 'server-only';
import { sql } from './db';

/*
 * What an auction shows about a player: past competitions (place, bouts, skill score), the strongest area
 * (best skill by percentage of its maximum, and the sparring record) and the last grade exam they sat
 * (the grade they appeared for, result, percentage, best subject).
 */
export type PlayerProfile = {
  competitions: { name: string; date: string; category: string; place: number | null; won: number; lost: number; skill: number | null }[];
  record: { bouts: number; won: number; lost: number; podiums: number; competitions: number };
  strongest: { skill: string | null; skillPct: number | null; sparring: string | null; summary: string };
  exam: { name: string; date: string | null; grade: string | null; result: string | null; percentage: number | null; rating: string | null; best: string | null } | null;
};

export async function playerProfile(who: { personId?: string | null; guestId?: string | null }, excludeCompetitionId?: string | null): Promise<PlayerProfile> {
  const cond = who.personId ? sql`(e.person_id = ${who.personId} or exists (select 1 from cmp_entry_member m where m.entry_id = e.id and m.person_id = ${who.personId}))` : sql`e.guest_id = ${who.guestId ?? '0'}`;
  const ents = await sql`select e.id, e.final_position, e.skill_score, c.id cid, c.name, c.start_date, k.name category, t.config,
      (select count(*) from cmp_bout b where b.status_code = 'DONE' and b.bye_flag = 'N' and b.winner_entry_id = e.id)::int won,
      (select count(*) from cmp_bout b where b.status_code = 'DONE' and b.bye_flag = 'N' and (b.red_entry_id = e.id or b.blue_entry_id = e.id) and b.draw_flag = 'N' and b.winner_entry_id is distinct from e.id)::int lost
    from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id join cmp_competition c on c.id = cc.competition_id join cmp_category k on k.id = cc.category_id
    left join cmp_eval_template t on t.id = coalesce(cc.eval_template_id, c.eval_template_id)
    where ${cond} and e.status_code <> 'WITHDRAWN' ${excludeCompetitionId ? sql`and c.id <> ${excludeCompetitionId}` : sql``}
    order by c.start_date desc, e.id desc`;
  const competitions = ents.slice(0, 4).map((e) => ({ name: e.name, date: e.start_date, category: e.category, place: e.final_position ?? null, won: e.won, lost: e.lost, skill: e.skill_score === null ? null : Number(e.skill_score) }));
  const won = ents.reduce((t, e) => t + e.won, 0), lost = ents.reduce((t, e) => t + e.lost, 0);
  // skills: percentage of the skill's maximum, averaged over the times it was performed
  const per = new Map<string, { name: string; pcts: number[] }>();
  if (ents.length) {
    const scores = await sql`select entry_id, stage_no, skill_key, sum(coalesce(score, 0)) - max(coalesce(negative, 0)) total from cmp_skill_score where entry_id in ${sql(ents.map((e) => String(e.id)))} group by entry_id, stage_no, skill_key`;
    for (const s of scores) {
      const e = ents.find((x) => String(x.id) === String(s.entry_id));
      const sk = (e?.config?.skills ?? []).find((x: any) => x.key === s.skill_key);
      const max = Number(sk?.max_marks) || null;
      if (!max) continue;
      const name = sk?.name ?? s.skill_key;
      const p = per.get(name) ?? { name, pcts: [] as number[] };
      p.pcts.push(Math.max(0, Math.min(100, (Number(s.total) / max) * 100)));
      per.set(name, p);
    }
  }
  const best = [...per.values()].map((p) => ({ name: p.name, pct: p.pcts.reduce((a, b) => a + b, 0) / p.pcts.length })).sort((a, b) => b.pct - a.pct)[0];
  const bouts = won + lost;
  const sparring = bouts ? `${won} won / ${lost} lost (${Math.round((won / bouts) * 100)}%)` : null;
  const parts: string[] = [best ? `${best.name} (${Math.round(best.pct)}% of the marks)` : null, bouts >= 2 && won / bouts >= 0.6 ? 'stick fight / sparring' : null].filter((x): x is string => !!x);
  // last grade exam they sat (the grade appeared for, not the one promoted to)
  let exam: PlayerProfile['exam'] = null;
  if (who.personId) {
    const [x] = await sql`select c.id, c.result_code, c.percentage, c.grade_rating, x.name, x.exam_date,
        (select name from student_grade_f g where g.id = coalesce(c.promoted_from_grade_id, c.current_grade_id) order by effective_start_date desc limit 1) grade
      from exam_candidate c join exam x on x.id = c.exam_id
      where c.person_id = ${who.personId} and c.result_code in ('PASS', 'FAIL') order by x.exam_date desc nulls last, c.id desc limit 1`;
    if (x) {
      const [b] = await sql`select (select name from subject_f f where f.id = s.subject_id order by effective_start_date desc limit 1) name, m.marks / nullif(s.max_marks, 0) pct
        from exam_mark m join exam_subject s on s.id = m.exam_subject_id where m.candidate_id = ${x.id} and m.marks is not null order by pct desc nulls last limit 1`;
      exam = { name: x.name, date: x.exam_date, grade: x.grade, result: x.result_code, percentage: x.percentage === null ? null : Number(x.percentage), rating: x.grade_rating, best: b?.name ?? null };
      if (b?.name && !best) parts.push(`${b.name} (best in the grade exam)`);
    }
  }
  return {
    competitions,
    record: { bouts, won, lost, podiums: ents.filter((e) => e.final_position && e.final_position <= 3).length, competitions: new Set(ents.map((e) => String(e.cid))).size },
    strongest: { skill: best?.name ?? null, skillPct: best ? Math.round(best.pct) : null, sparring, summary: parts.join(' · ') || 'Not enough results yet' },
    exam,
  };
}
