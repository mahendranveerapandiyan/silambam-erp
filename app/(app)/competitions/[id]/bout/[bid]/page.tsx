import Link from 'next/link';
import { assertCompetitionAccess } from '@/lib/cmpCompetition';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { todayISO } from '@/lib/util';
import { categoryDay, canScore, entriesOf } from '@/lib/cmpDay';
import { carried, carriesSkill } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, type SP } from '@/components/ui';
import { Timer } from '@/components/cmp/Timer';
import { BoutSheet } from '@/components/cmp/BoutSheet';
import { saveBout } from '../../../dayActions';
import { BoutExtras } from '@/components/cmp/BoutExtras';
import { matchRules, sideInfo } from '@/lib/matchRules';

/** Score one sparring bout – red v blue, with the round timer. */
export default async function Bout({ params, searchParams }: { params: Promise<{ id: string; bid: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_SCORE_PRV']);
  const { id, bid } = await params;
  if (!(await assertCompetitionAccess(u, id))) notFound();
  const [b] = await sql`select b.* from cmp_bout b join cmp_comp_category cc on cc.id = b.comp_category_id where b.id = ${bid} and cc.competition_id = ${id}`;
  if (!b || b.bye_flag === 'Y') notFound();
  const d = await categoryDay(String(b.comp_category_id), u.enterpriseId);
  if (!d || !d.cfg) notFound();
  const scorer = await canScore(u, d);
  const sp = d.cfg.sparring;
  const ents = new Map((await entriesOf(String(d.k.id))).map((e) => [String(e.id), e]));
  const seq = carriesSkill(d.process, d.cfg);
  const extra = new Map((await sql`select e.id, e.person_id, coalesce(e.team_id, e.play_team_id) team_id, e.guest_id, t.name team_name, t.logo_data is not null has_logo,
      (select g.photo_data is not null from cmp_guest g where g.id = e.guest_id) guest_photo,
      (select sc.name from cmp_guest g join cmp_school sc on sc.id = g.school_id where g.id = e.guest_id) guest_school,
      exists (select 1 from person_photo ph where ph.person_id = e.person_id) has_photo,
      (select count(*) from cmp_bout x where x.comp_category_id = e.comp_category_id and x.status_code = 'DONE' and x.bye_flag = 'N' and x.winner_entry_id = e.id and x.id <> ${bid})::int wins
    from cmp_entry e left join cmp_team t on t.id = coalesce(e.team_id, e.play_team_id) where e.id in ${sql([b.red_entry_id, b.blue_entry_id])}`).map((r) => [String(r.id), r]));
  const side = (key: 'RED' | 'BLUE', eid: unknown, color: { name: string; hex: string }) => {
    const e = ents.get(String(eid));
    const x = extra.get(String(eid));
    const skillNames = d.process === 'SKILL_SPARRING' ? 'Individual Score' : e?.skills?.length ? e.skills.map((s: string) => d.cfg!.skills.find((x) => x.key === s)?.name ?? s).join(' + ') : 'Skill score';
    return { key, color, name: e?.name ?? '?', detail: [e?.slot_no ? `Slot ${e.slot_no}` : null, e?.team_name ? e.members : e?.assignment_number].filter(Boolean).join(' · '),
      sub: superSub(key) ?? e?.sub_name ?? null, carry: seq ? carried(d.cfg!.combine, e?.skill_score === null || e?.skill_score === undefined ? null : Number(e.skill_score)) : 0, carryLabel: seq && d.cfg!.combine.carry !== 'NONE' ? skillNames : null,
      photo: x?.has_photo ? `/api/photo/${x.person_id}` : x?.guest_photo ? `/api/guest-photo/${x.guest_id}` : null, teamName: x?.team_name ?? (x?.guest_school ? `Guest – ${x.guest_school}` : null), teamLogo: x?.has_logo ? `/api/team-logo/${x.team_id}` : null, form: x?.wins ?? 0 };
  };
  const scores = await sql`select * from cmp_bout_score where bout_id = ${bid}`;
  const [cm] = await sql`select match_rules from cmp_competition where id = ${id}`;
  const rules = matchRules(cm?.match_rules);
  const redInfo = await sideInfo(b, 'RED', rules), blueInfo = await sideInfo(b, 'BLUE', rules);
  const superSub = (k: 'RED' | 'BLUE') => { const x = (k === 'RED' ? redInfo : blueInfo)?.sub; return x ? `${x.in_name} for ${x.out_name} (Super Sub)` : null; };
  const bsk = d.process === 'OPTION' ? await sql`select * from cmp_bout_skill where bout_id = ${bid}` : [];
  const option = d.process === 'OPTION' ? {
    skills: d.cfg.skills, combine: d.cfg.combine, total: d.cfg.skill_total, methods: { RED: (b.red_methods ?? []) as string[], BLUE: (b.blue_methods ?? []) as string[] },
    scores: Object.fromEntries(bsk.filter((r) => r.section_key !== '_neg' && r.score !== null).map((r) => [`${r.side}_${r.skill_key}_${r.section_key}`, String(Number(r.score))])),
    neg: Object.fromEntries(bsk.filter((r) => r.section_key === '_neg').map((r) => [`${r.side}_${r.skill_key}`, { neg: r.negative === null ? '' : String(Number(r.negative)), reason: r.negative_reason ?? '' }])),
  } : null;
  const initial = Object.fromEntries(scores.map((r) => [`${r.side}_${r.round_key}_${r.sub_flag}`, {
    points: r.points === null ? '' : String(Number(r.points)), negative: r.negative === null ? '' : String(Number(r.negative)), reason: r.negative_reason ?? '', warnings: r.warnings === null ? '' : String(r.warnings),
  }]));
  const L = async (t: string) => (await lookupOptions(t, todayISO())).map((o) => ({ value: o.value, label: o.label }));
  const tieAll = await L('CMP_TIE_BREAK');
  const stageFormat = d.stages.find((s) => s.stage_no === b.stage_no)?.format ?? 'KNOCKOUT';
  const winnerSide = String(b.winner_entry_id) === String(b.red_entry_id) ? 'RED' : String(b.winner_entry_id) === String(b.blue_entry_id) ? 'BLUE' : '';
  const back = `/competitions/${id}/bout/${bid}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={`${d.k.name} – ${b.third_place_flag === 'Y' ? '3rd place match' : `bout #${b.bout_no}`}`} subtitle={<>{d.stages.find((s) => s.stage_no === b.stage_no)?.name} · round {b.round_no}{b.group_no ? ` · group ${String.fromCharCode(64 + Number(b.group_no))}` : ''} · {d.k.arena_name ?? ''}</>}
        actions={<Link href={`/competitions/${id}/day/${d.k.id}`} className="btn">Back to fixtures</Link>} />
      <Flash sp={await searchParams} />
      <div className="mb-3"><Timer presets={sp.rounds.map((r) => ({ label: r.name, sec: r.time_sec }))} rest={sp.rest_sec} extra={sp.extra_time_sec} /></div>
      <form action={saveBout.bind(null, String(d.k.id), bid)} className="card space-y-3" key={`${b.scored_at ?? ''}`}>
        <Back to={back} />
        <BoutSheet sides={[side('RED', b.red_entry_id, sp.colors[0]), side('BLUE', b.blue_entry_id, sp.colors[1])]} rounds={sp.rounds} allowSub={sp.allow_sub && d.k.competition_type === 'TEAM'}
          negative={sp.negative} warnings={sp.warnings} initial={initial} dq={b.disqualified_entry_id ? (String(b.disqualified_entry_id) === String(b.red_entry_id) ? 'RED' : 'BLUE') : ''} dqReasonInit={b.disqualify_reason ?? ''}
          tieInit={b.decided_by === 'TIE_BREAK' ? winnerSide : ''} tieMethodInit={b.tie_break_code ?? ''} negReasons={await L('CMP_NEGATIVE_REASON')} dqReasons={await L('CMP_DISQUALIFY_REASON')}
          tieBreaks={sp.tie_breaks.map((t) => tieAll.find((x) => x.value === t) ?? { value: t, label: t })} pointsStage={stageFormat === 'POINTS'} readOnly={!scorer} option={option}
          announced={b.status_code === 'DONE' ? (b.draw_flag === 'Y' ? `Draw ${Number(b.red_total)} : ${Number(b.blue_total)}` : `${ents.get(String(b.winner_entry_id))?.name ?? '?'} (${Number(b.red_total)} : ${Number(b.blue_total)})`) : null} />
      </form>
      <BoutExtras compId={id} boutId={bid} rules={rules} sides={[{ key: 'RED', info: redInfo }, { key: 'BLUE', info: blueInfo }]} colors={sp.colors} canAct={scorer}
        reviewAllowed={rules.review.processes.includes(d.process)} done={b.status_code === 'DONE'} rounds={sp.rounds.map((r) => r.name)} />
    </div>
  );
}
