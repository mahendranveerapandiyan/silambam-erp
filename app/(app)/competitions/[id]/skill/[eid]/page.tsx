import Link from 'next/link';
import { assertCompetitionAccess } from '@/lib/cmpCompetition';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { todayISO } from '@/lib/util';
import { categoryDay, canScore, entriesOf, skillMarks, refreshSkillScores } from '@/lib/cmpDay';
import { fmtTime, sectionMark, fmtScore } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, type SP } from '@/components/ui';
import { Timer } from '@/components/cmp/Timer';
import { NegativeInput } from '@/components/cmp/NegativeInput';
import { saveSkillSheet } from '../../../dayActions';

/** Evaluate one participant's skill(s): sections like an exam template, time limit, negative marks with reason. */
export default async function SkillSheet({ params, searchParams }: { params: Promise<{ id: string; eid: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_SCORE_PRV']);
  const { id, eid } = await params;
  if (!(await assertCompetitionAccess(u, id))) notFound();
  const [e0] = await sql`select e.comp_category_id from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where e.id = ${eid} and cc.competition_id = ${id}`;
  if (!e0) notFound();
  const d = await categoryDay(String(e0.comp_category_id), u.enterpriseId);
  if (!d || !d.cfg) notFound();
  const e = (await entriesOf(String(d.k.id))).find((x) => String(x.id) === eid);
  if (!e) notFound();
  const scorer = await canScore(u, d);
  const skills = d.cfg.skills.filter((s) => !e.skills?.length || e.skills.includes(s.key));
  const rows = await sql`select * from cmp_skill_score where entry_id = ${eid}`;
  await refreshSkillScores(d);
  const marks = (await skillMarks(d, [eid])).get(eid) ?? {};
  const sd = (d.k.score_display ?? 'EXACT') as string;
  const totalLabel = d.cfg.skill_total === 'AVERAGE' ? 'Average' : 'Total';
  const val = (sk: string, sec: string) => rows.find((r) => r.skill_key === sk && r.section_key === sec);
  const reasons = (await lookupOptions('CMP_NEGATIVE_REASON', todayISO())).map((o) => ({ value: o.value, label: o.label }));
  const back = `/competitions/${id}/skill/${eid}`;
  return (
    <div className="max-w-5xl">
      <PageHeader title={`${e.name} – skills`} subtitle={<>{d.k.name} · {e.slot_no ? `slot ${e.slot_no} · ` : ''}{e.assignment_number ?? ''} · score so far: <b>{e.skill_score ?? '—'}</b></>}
        actions={<Link href={`/competitions/${id}/day/${d.k.id}`} className="btn">Back to the category</Link>} />
      <Flash sp={await searchParams} />
      <div className="mb-3"><Timer presets={skills.map((s) => ({ label: s.name, sec: s.time_sec }))} /></div>
      <form action={saveSkillSheet.bind(null, String(d.k.id), eid)} className="space-y-4">
        <Back to={back} />
        {skills.map((s) => {
          const neg = val(s.key, '_neg');
          return (
            <div key={s.key} id={s.key} className="card scroll-mt-24" data-skill-sheet={s.name}>
              <div className="mb-2 flex items-center justify-between"><h2 className="h2">{s.name}</h2><span className="text-sm text-slate-500">{marks[s.key] !== undefined && marks[s.key] !== null ? <b className="mr-2 text-lg text-slate-900" data-mark>{fmtScore(marks[s.key], sd)} / {s.max_marks}</b> : `marked out of ${s.max_marks}`}{s.time_sec ? ` · max time ${fmtTime(s.time_sec)}` : ''}</span></div>
              <table className="tbl"><thead><tr><th>Section</th><th>Weight</th><th>Score (out of {s.max_marks})</th><th className="text-right">Marks (score × weight)</th></tr></thead>
                <tbody>{s.sections.map((x) => {
                  const v = val(s.key, x.key)?.score;
                  return (
                    <tr key={x.key}><td>{x.name}</td><td>{x.weight}%</td>
                      <td>{x.input === 'LOV'
                        ? <select name={`s_${s.key}_${x.key}`} defaultValue={v === null || v === undefined ? '' : String(Number(v))} disabled={!scorer} className="input !w-56"><option value="">—</option>{x.values.map((lv) => <option key={lv.label} value={lv.value}>{lv.label} ({lv.value})</option>)}</select>
                        : <input name={`s_${s.key}_${x.key}`} type="number" step="0.5" min={x.min} max={x.max} defaultValue={v === null || v === undefined ? '' : Number(v)} disabled={!scorer} className="input !w-32" placeholder={`${x.min}–${x.max}`} />}</td>
                      <td className="text-right tabular-nums" data-section-mark>{(() => { const m = sectionMark(s, x, v === null || v === undefined ? null : Number(v)); return m === null ? '—' : `${Number(v)} × ${x.weight}% = ${m}`; })()}</td></tr>
                  );
                })}</tbody>
                <tfoot><tr><td colSpan={3} className="text-right text-xs text-slate-500">Total = sum of (score × weight %){s.negative.enabled ? ' − negative marks' : ''}</td><td className="text-right font-semibold">{marks[s.key] == null ? '—' : fmtScore(marks[s.key], sd)}</td></tr></tfoot></table>
              <div className="mt-2 flex flex-wrap items-end gap-3 text-sm">
                {s.negative.enabled && <NegativeInput name={`n_${s.key}`} reasonName={`nr_${s.key}`} min={s.negative.min} max={s.negative.max} reasonRequired={s.negative.reason_required} reasons={reasons} disabled={!scorer}
                  value={neg?.negative === null || neg?.negative === undefined ? '' : String(Number(neg.negative))} reason={neg?.negative_reason ?? ''} />}
                <label>Time taken (seconds)<input name={`t_${s.key}`} type="number" min={0} defaultValue={neg?.time_taken_sec ?? ''} disabled={!scorer} className="input !w-28" /></label>
                {scorer && <button name="_stay" value={s.key} className="btn btn-primary ml-auto" data-save-skill>Save {s.name}</button>}
              </div>
            </div>
          );
        })}
        <div className="card" data-skill-summary>
          <table className="tbl"><thead><tr>{skills.map((s) => <th key={s.key} className="text-right">{s.name}</th>)}<th className="text-right">{totalLabel}</th></tr></thead>
            <tbody><tr>{skills.map((s) => <td key={s.key} className="text-right tabular-nums">{marks[s.key] == null ? '—' : fmtScore(marks[s.key], sd)}</td>)}<td className="text-right text-lg font-bold">{e.skill_score == null ? '—' : fmtScore(e.skill_score, sd)}</td></tr></tbody></table>
          <p className="mt-1 text-xs text-slate-500">{totalLabel} = {d.cfg.skill_total === 'AVERAGE' ? 'average' : 'sum'} of the skills (set on the evaluation template). Saved values – press Save to update.</p>
        </div>
        {scorer && <div className="flex justify-end gap-2"><button name="_stay" value="1" className="btn">Save</button><button className="btn btn-primary">Save &amp; back to the category</button></div>}
      </form>
    </div>
  );
}
