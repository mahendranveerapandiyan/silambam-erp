import Link from 'next/link';
import { assertCompetitionAccess } from '@/lib/cmpCompetition';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { categoryDay, canScore, entriesOf, boutsOf, stageEntrants, standings, nextRoundEntrants, stageTarget, fights, showsSkill, skillMarks, refreshSkillScores } from '@/lib/cmpDay';
import { BYE_SYSTEMS, DRAW_METHODS, label3, processLabel, fmtScore, SCORE_DISPLAYS } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Badge, Empty, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { setScoreDisplay, saveSlots, startFixtures, nextRound, finishStage, resetFixtures } from '../../../dayActions';
import { can } from '@/lib/auth';

const PLACE = ['', '🥇 1st', '🥈 2nd', '🥉 3rd'];

/** Competition day for one category: slots, fixtures by stage, scoring links, points tables, results. */
export default async function CategoryDay({ params, searchParams }: { params: Promise<{ id: string; cc: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_SCORE_PRV']);
  const { id, cc } = await params;
  if (!(await assertCompetitionAccess(u, id))) notFound();
  const d = await categoryDay(cc, u.enterpriseId);
  if (!d || String(d.k.competition_id) !== id) notFound();
  const scorer = await canScore(u, d);
  const back = `/competitions/${id}/day/${cc}`;
  const entries = await entriesOf(cc);
  const byId = new Map(entries.map((e) => [String(e.id), e]));
  const name = (eid: unknown) => (eid ? byId.get(String(eid))?.name ?? '?' : '—');
  const slot = (eid: unknown) => byId.get(String(eid))?.slot_no;
  const bouts = await boutsOf(cc);
  const started = bouts.length > 0;
  const fighters = entries.filter((e) => fights(d, e));
  const skillers = entries.filter((e) => showsSkill(d, e));
  const cur = Number(d.k.current_stage);
  const stage = d.stages.find((s) => s.stage_no === cur);
  const colors = d.cfg?.sparring.colors ?? [{ name: 'Red', hex: '#dc2626' }, { name: 'Blue', hex: '#2563eb' }];
  const done = d.k.status_code === 'COMPLETED';
  const nx = started && stage?.format === 'KNOCKOUT' && !done ? await nextRoundEntrants(d, cur) : null;
  const stageOver = nx ? !nx.pending && nx.ids.length <= stageTarget(d, stage!) : stage?.format === 'POINTS' && started && bouts.filter((b) => b.stage_no === cur).every((b) => b.status_code === 'DONE');
  const skillMeta = d.cfg?.skills ?? [];
  // the skills shown in this category (by anyone) – one column each, then the total
  const shownSkills = skillMeta.filter((sk) => skillers.some((e) => !e.skills?.length || e.skills.includes(sk.key)));
  const marks = await skillMarks(d, skillers.map((e) => String(e.id)));
  const totalLabel = d.cfg?.skill_total === 'AVERAGE' ? 'Average' : 'Total';
  const sd = (d.k.score_display ?? 'EXACT') as string; // exact (2 decimals) / rounded / rounded up

  const meth = (m: string[] | null) => (m?.length ? <div className="text-xs font-normal text-slate-500">{m.map((x) => skillMeta.find((s) => s.key === x)?.name ?? x).join(' + ')}</div> : null);
  const BoutRow = ({ b }: { b: (typeof bouts)[number] }) => (
    <tr data-bout={b.id}>
      <td className="text-xs text-slate-500">#{b.bout_no}</td>
      <td className={String(b.winner_entry_id) === String(b.red_entry_id) ? 'font-bold' : ''}><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors[0].hex }} />{name(b.red_entry_id)} <span className="text-xs text-slate-400">{slot(b.red_entry_id) ? `#${slot(b.red_entry_id)}` : ''}</span>{meth(b.red_methods)}</td>
      <td className="text-center">{b.bye_flag === 'Y' ? <Badge color="gray">Bye</Badge> : b.status_code === 'DONE' ? <b>{Number(b.red_total)} : {Number(b.blue_total)}</b> : b.status_code === 'LIVE' ? <><span className="tabular-nums">{Number(b.red_total ?? 0)} : {Number(b.blue_total ?? 0)}</span> <Badge color="amber">live</Badge></> : 'v'}</td>
      <td className={String(b.winner_entry_id) === String(b.blue_entry_id) ? 'font-bold' : ''}>{b.blue_entry_id ? <><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors[1].hex }} />{name(b.blue_entry_id)} <span className="text-xs text-slate-400">{slot(b.blue_entry_id) ? `#${slot(b.blue_entry_id)}` : ''}</span>{meth(b.blue_methods)}</> : '—'}</td>
      <td className="text-sm">{b.bye_flag === 'Y' ? 'goes through' : b.status_code === 'LIVE' ? <span className="text-slate-500">in progress</span> : b.draw_flag === 'Y' ? 'Draw' : b.winner_entry_id ? <>{name(b.winner_entry_id)}{b.decided_by === 'DISQUALIFICATION' ? ' (DQ)' : b.decided_by === 'TIE_BREAK' ? ` (${String(b.tie_break_code ?? '').toLowerCase()})` : ''}</> : ''}</td>
      <td>{b.bye_flag !== 'Y' && scorer && <Link className={`btn btn-sm ${b.status_code === 'DONE' ? '' : 'btn-primary'}`} href={`/competitions/${id}/bout/${b.id}`}>{b.status_code === 'DONE' ? 'View / correct' : b.status_code === 'LIVE' ? 'Continue' : 'Score'}</Link>}</td>
    </tr>
  );

  return (
    <div className="max-w-7xl">
      <PageHeader title={`${d.k.name}`} subtitle={<>{d.k.competition_name} · {d.k.arena_name ?? 'no arena'} · {d.template?.name} ({processLabel(d.process)}) · {d.type?.name} · bye: {label3(BYE_SYSTEMS, d.k.bye)} · order: {label3(DRAW_METHODS, d.k.draw)}</>}
        actions={<>{can(u, 'CD_COMPETITION_PRV', 'WRITE') && started && <form action={resetFixtures.bind(null, cc)}><Back to={back} /><ConfirmButton className="btn text-red-700" message={`Delete all fixtures, bout scores and results of ${d.k.name} and make them again? Skill scores are kept.`}>Reset fixtures</ConfirmButton></form>}
          <Link href={`/competitions/${id}?tab=day`} className="btn">All categories</Link></>} />
      <Flash sp={await searchParams} />
      {!scorer && <p className="mb-3 rounded bg-amber-50 p-2 text-sm text-amber-800">You can view this category; only the organisers and the staff of its arena can score.</p>}

      {/* participants and slot numbers */}
      <form action={saveSlots.bind(null, cc)} className="card mb-4" data-slots>
        <Back to={back} />
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="h2">Participants ({entries.length})</h2>
          {skillers.length > 0 && <div className="flex items-center gap-1 text-sm" data-score-display><span className="text-slate-500">Scores:</span>
            {SCORE_DISPLAYS.map(([k, l]) => scorer
              ? <button key={k} formAction={setScoreDisplay.bind(null, cc, k)} formNoValidate className={`btn btn-sm ${sd === k ? 'btn-primary' : ''}`}>{l}</button>
              : sd === k ? <span key={k} className="badge bg-gray-100">{l}</span> : null)}</div>}
          {scorer && !started && <button className="btn btn-primary">Save &amp; rearrange by slot</button>}</div>
        <table className="tbl"><thead><tr><th className="w-24">Slot</th>{d.k.bye === 'TOP_SEED' && <th className="w-20">Seed</th>}<th>Participant</th><th>Competes by</th>{skillers.length > 0 && <>{shownSkills.map((sk) => <th key={sk.key} className="text-right">{sk.name}<div className="text-[10px] font-normal normal-case text-slate-400">/ {sk.max_marks}</div></th>)}<th className="text-right">{totalLabel}</th><th /></>}<th>Status</th>{done && <th>Position</th>}</tr></thead>
          <tbody>{entries.map((e) => (
            <tr key={e.id} data-entry={e.name}>
              <td>{scorer && !started ? <input name={`slot_${e.id}`} type="number" min={1} defaultValue={e.slot_no ?? ''} className="input !py-1" /> : e.slot_no ?? '—'}</td>
              {d.k.bye === 'TOP_SEED' && <td>{scorer && !started ? <input name={`seed_${e.id}`} type="number" min={1} defaultValue={e.seed_no ?? ''} className="input !py-1" /> : e.seed_no ?? '—'}</td>}
              <td className="font-medium">{e.name}<div className="text-xs text-slate-500">{e.team_name ? [e.members, e.sub_name && `SUB: ${e.sub_name}`].filter(Boolean).join(' · ') : e.guest_ref ? <>{e.assignment_number} · <span className="rounded bg-amber-100 px-1 text-amber-800">Guest – {e.guest_school}</span></> : <>{e.assignment_number}{e.play_team_name && <span className="ml-1 rounded bg-blue-100 px-1 text-blue-800">{e.play_team_name}</span>}</>}</div></td>
              <td className="text-sm">{d.process === 'OPTION' ? <span className="text-slate-500">chosen in the arena, at each bout</span> : [fights(d, e) && 'Sparring', showsSkill(d, e) && (e.skills?.length ? e.skills.map((s: string) => skillMeta.find((x) => x.key === s)?.name ?? s).join(', ') : 'Skills')].filter(Boolean).join(' + ')}</td>
              {skillers.length > 0 && <>
                {shownSkills.map((sk) => { const takes = showsSkill(d, e) && (!e.skills?.length || e.skills.includes(sk.key)); const m = marks.get(String(e.id))?.[sk.key];
                  return <td key={sk.key} className="text-right tabular-nums" data-skill-mark={sk.name}>{!takes ? <span className="text-slate-300">·</span> : m === null || m === undefined ? <span className="text-slate-400">—</span> : fmtScore(m, sd)}</td>; })}
                <td className="text-right tabular-nums" data-skill-total>{showsSkill(d, e) && (e.skill_score !== null ? <b>{fmtScore(e.skill_score, sd)}</b> : <span className="text-slate-400">—</span>)}</td>
                <td>{showsSkill(d, e) && scorer && <Link className="link text-sm" href={`/competitions/${id}/skill/${e.id}`}>{e.skill_done_flag === 'Y' ? 'edit' : 'evaluate'}</Link>}</td>
              </>}
              <td><Badge color={e.status_code === 'REGISTERED' ? 'green' : e.status_code === 'DISQUALIFIED' ? 'red' : 'gray'}>{e.status_code === 'REGISTERED' ? (done ? 'Finished' : 'In') : e.status_code}</Badge></td>
              {done && <td className="font-semibold">{e.final_position ? PLACE[e.final_position] ?? `${e.final_position}th` : ''}</td>}
            </tr>))}</tbody></table>
        {!entries.length && <Empty>Nobody registered.</Empty>}
        {(d.process === 'SKILL_SPARRING' || (d.process === 'OPTION' && d.cfg?.combine.mode === 'SEQUENCE')) && <p className="mt-2 text-xs text-slate-500">Skills first: each participant&apos;s {d.process === 'SKILL_SPARRING' ? 'individual score' : 'skill score'} {d.cfg!.combine.carry === 'NONE' ? 'is kept separate' : `opens their bouts as the Individual Score${d.cfg!.combine.carry === 'FACTOR' ? ` (× ${d.cfg!.combine.factor})` : ''}`} – evaluate everyone&apos;s skills and enter the slot numbers, then make the fixtures.</p>}
      </form>

      {/* fixtures */}
      {fighters.length > 0 && (
        <div className="card mb-4" data-fixtures>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="h2">Fixtures {stage && started && <span className="text-base font-normal text-slate-500">· now: {stage.name}</span>}</h2>
            {scorer && !started && (
              <form action={startFixtures.bind(null, cc)} className="flex items-center gap-2"><Back to={back} />
                {d.k.bye === 'MANUAL' && d.stages[0]?.format === 'KNOCKOUT' && fighters.length % 2 === 1 && <select name="bye_entry" className="input !w-auto"><option value="">— bye goes to —</option>{fighters.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
                <ConfirmButton className="btn btn-primary" message="Make the fixtures now? Slot numbers can no longer change afterwards.">Make fixtures ({d.stages[0]?.name})</ConfirmButton></form>)}
          </div>
          {!started && <p className="text-sm text-slate-500">{d.k.draw === 'SLOT' || d.k.draw === 'MANUAL' ? 'Enter every participant’s slot number above, save, then make the fixtures – neighbours in slot order fight each other.' : 'The order is decided when the fixtures are made.'}</p>}
          {d.stages.filter((s) => bouts.some((b) => b.stage_no === s.stage_no)).map((s) => {
            const sb = bouts.filter((b) => b.stage_no === s.stage_no);
            return (
              <div key={s.stage_no} className="mb-4" data-stage={s.stage_no}>
                <div className="mb-1 font-semibold">{s.name} <span className="text-xs font-normal text-slate-500">({s.format === 'POINTS' ? 'points table' : 'knockout'})</span></div>
                {s.format === 'POINTS' ? (
                  <PointsStage d={d} stageNo={s.stage_no} sb={sb} name={name} BoutRow={BoutRow} />
                ) : [...new Set(sb.map((b) => b.round_no))].map((r) => {
                  const rbAll = sb.filter((b) => b.round_no === r);
                  const rb = rbAll.filter((b) => b.third_place_flag !== 'Y');
                  const thirdB = rbAll.filter((b) => b.third_place_flag === 'Y');
                  const remaining = rb.length;
                  const label = remaining === 1 && sb.filter((b) => b.round_no > r).length === 0 && s.stage_no === Math.max(...d.stages.map((x) => x.stage_no)) ? 'Final' : remaining === 2 && rb.every((b) => b.bye_flag !== 'Y') ? 'Semi Finals' : `Round ${r}`;
                  return (<div key={r} className="mb-3"><div className="text-sm font-medium text-slate-600">{label}</div>
                    <table className="tbl"><tbody>{rb.map((b) => <BoutRow key={b.id} b={b} />)}</tbody></table>
                    {thirdB.length > 0 && <><div className="mt-2 text-sm font-medium text-slate-600" data-third-place>3rd place match</div><table className="tbl"><tbody>{thirdB.map((b) => <BoutRow key={b.id} b={b} />)}</tbody></table></>}</div>);
                })}
              </div>
            );
          })}
          {scorer && started && !done && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              {stage?.format === 'KNOCKOUT' && nx && !nx.pending && !stageOver && (
                <form action={nextRound.bind(null, cc)} className="flex items-center gap-2"><Back to={back} />
                  {d.k.bye === 'MANUAL' && nx.ids.length % 2 === 1 && <select name="bye_entry" className="input !w-auto"><option value="">— bye goes to —</option>{nx.ids.map((x) => <option key={x} value={x}>{name(x)}</option>)}</select>}
                  <button className="btn btn-primary">Make round {nx.round} ({nx.ids.length} left)</button></form>)}
              {nx?.pending ? <span className="text-sm text-slate-500">{nx.pending} bout(s) of round {nx.round} still to score.</span> : null}
              {stageOver && <form action={finishStage.bind(null, cc)}><Back to={back} /><ConfirmButton className="btn btn-primary" message={cur === Math.max(...d.stages.map((x) => x.stage_no)) ? 'Finish this category and announce the positions?' : `Close ${stage?.name} and move the qualifiers on?`}>
                {cur === Math.max(...d.stages.map((x) => x.stage_no)) ? 'Finish & announce results' : `Close ${stage?.name} → ${d.stages.find((x) => x.stage_no === cur + 1)?.name}`}</ConfirmButton></form>}
            </div>
          )}
        </div>
      )}

      {/* skills only (skill process, or option based – nobody fights) */}
      {fighters.length === 0 && skillers.length > 0 && scorer && !done && (
        <form action={finishStage.bind(null, cc)} className="card"><Back to={back} />
          <p className="mb-2 text-sm">When every participant is evaluated, rank them by their skill score.</p>
          <ConfirmButton className="btn btn-primary" message="Rank the participants and announce the results?">Finish &amp; announce results</ConfirmButton></form>
      )}
    </div>
  );
}

async function PointsStage({ d, stageNo, sb, name, BoutRow }: { d: NonNullable<Awaited<ReturnType<typeof categoryDay>>>; stageNo: number; sb: any[]; name: (e: unknown) => string; BoutRow: (p: { b: any }) => React.ReactNode }) {
  const table = await standings(d, stageNo);
  const ents = await stageEntrants(String(d.k.id), stageNo);
  const groups = [...new Set(ents.map((e) => e.group_no))];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {groups.map((g) => (
        <div key={g} data-group={g}>
          <div className="text-sm font-medium">Group {String.fromCharCode(64 + Number(g))}</div>
          <table className="tbl mb-2 text-sm"><thead><tr><th>#</th><th>Participant</th><th>P</th><th>W</th><th>D</th><th>L</th><th>For</th><th>Agst</th><th>Pts</th></tr></thead>
            <tbody>{table.filter((r) => r.group_no === g).map((r, i) => <tr key={r.entry_id}><td>{i + 1}</td><td>{name(r.entry_id)}</td><td>{r.played}</td><td>{r.won}</td><td>{r.drawn}</td><td>{r.lost}</td><td>{r.sf}</td><td>{r.sa}</td><td className="font-bold">{r.points}</td></tr>)}</tbody></table>
          <table className="tbl"><tbody>{sb.filter((b) => b.group_no === g).map((b) => <BoutRow key={b.id} b={b} />)}</tbody></table>
        </div>
      ))}
    </div>
  );
}
