'use client';
import { useState } from 'react';
import { key, fmtTime, parseTime, type TemplateConfig, type Skill, type Section, type Round } from '@/lib/cmpConfig';

/*
 * Evaluation template builder: skills (with sections like an exam template, time limit, negative marks),
 * sparring (colours, timed rounds, extra rounds for ties, negative marks, warnings, substitutes, tie-break)
 * and – for option based – how the two combine. Posts the whole configuration as JSON ("config").
 */

type Opt = { value: string; label: string };

function Time({ sec, on }: { sec: number; on: (s: number) => void }) {
  const [v, setV] = useState(fmtTime(sec));
  return <input className="input !py-1" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const s = parseTime(v); on(s); setV(fmtTime(s)); }} placeholder="m:ss" />;
}
function Num({ v, on, step = 1, min }: { v: number; on: (n: number) => void; step?: number; min?: number }) {
  return <input type="number" className="input !py-1" step={step} min={min} value={Number.isFinite(v) ? v : ''} onChange={(e) => on(Number(e.target.value))} />;
}
const lovText = (x: Section) => x.values.map((v) => `${v.label}=${v.value}`).join('; ');
const parseLov = (t: string) => t.split(/[;\n]/).map((p) => p.trim()).filter(Boolean).map((p) => { const [l, v] = p.split('='); return { label: (l ?? '').trim(), value: Number((v ?? l).trim()) || 0 }; });

export function TemplateBuilder({ process, initial, tieBreaks }: { process: string; initial: TemplateConfig; tieBreaks: Opt[] }) {
  const [c, setC] = useState<TemplateConfig>(initial);
  const skills = process !== 'SPARRING', sparring = process !== 'SKILL';
  const setSkill = (i: number, p: Partial<Skill>) => setC((x) => ({ ...x, skills: x.skills.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  const setSec = (i: number, k: number, p: Partial<Section>) => setSkill(i, { sections: c.skills[i].sections.map((s, j) => (j === k ? { ...s, ...p } : s)) });
  const sp = c.sparring;
  const setSp = (p: Partial<typeof sp>) => setC((x) => ({ ...x, sparring: { ...x.sparring, ...p } }));
  const setRound = (i: number, p: Partial<Round>) => setSp({ rounds: sp.rounds.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const cb = c.combine;
  const setCb = (p: Partial<typeof cb>) => setC((x) => ({ ...x, combine: { ...x.combine, ...p } }));

  return (
    <div className="space-y-4" data-builder>
      <input type="hidden" name="config" value={JSON.stringify(c)} />

      {skills && (
        <div className="card" data-skills>
          <div className="mb-2 flex items-center justify-between"><h2 className="h2">Skills</h2>
            <button type="button" className="btn btn-sm" onClick={() => setC((x) => ({ ...x, skills: [...x.skills, { key: key('sk'), name: 'New skill', time_sec: 120, max_marks: 10, sections: [{ key: key('s'), name: 'Technique', input: 'RANGE', min: 0, max: 10, weight: 100, values: [] }], negative: { enabled: false, min: 0, max: 0, reason_required: false } }] }))}>+ Skill</button></div>
          <p className="mb-2 text-sm text-slate-500">Each skill is marked out of its maximum from its sections (weighted, like an exam evaluation template). Negative marks are deducted from the skill.</p>
          <label className="mb-3 flex items-center gap-2 text-sm" data-skill-total>Skill score of a participant =
            <select className="input !w-auto !py-1" value={c.skill_total} onChange={(e) => setC((x) => ({ ...x, skill_total: e.target.value === 'AVERAGE' ? 'AVERAGE' : 'SUM' }))}>
              <option value="SUM">Sum (total) of the skills</option><option value="AVERAGE">Average of the skills</option></select></label>
          <div className="space-y-4">{c.skills.map((s, i) => (
            <div key={s.key} className="rounded-lg border border-slate-200 p-3" data-skill={s.name}>
              <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <label className="text-sm">Skill<input className="input !py-1" value={s.name} onChange={(e) => setSkill(i, { name: e.target.value })} /></label>
                <label className="text-sm">Max time (m:ss)<Time sec={s.time_sec} on={(v) => setSkill(i, { time_sec: v })} /></label>
                <label className="text-sm">Marked out of<Num v={s.max_marks} step={0.5} min={0} on={(v) => setSkill(i, { max_marks: v })} /></label>
                <button type="button" className="btn btn-sm self-end text-red-700" onClick={() => setC((x) => ({ ...x, skills: x.skills.filter((_, j) => j !== i) }))}>Remove skill</button>
              </div>
              <table className="tbl mt-2"><thead><tr><th>Section</th><th>Input</th><th>Min</th><th>Max</th><th>List of values (label=value; …)</th><th>Weight %</th><th /></tr></thead>
                <tbody>{s.sections.map((x, k) => (
                  <tr key={x.key}>
                    <td><input className="input !py-1" value={x.name} onChange={(e) => setSec(i, k, { name: e.target.value })} /></td>
                    <td><select className="input !py-1" value={x.input} onChange={(e) => setSec(i, k, { input: e.target.value as Section['input'], values: e.target.value === 'LOV' && !x.values.length ? [{ label: 'Excellent', value: 3 }, { label: 'Good', value: 2 }, { label: 'Average', value: 1 }] : x.values })}><option value="RANGE">Score range</option><option value="LOV">Rating (list)</option></select></td>
                    <td>{x.input === 'RANGE' ? <Num v={x.min} step={0.5} on={(v) => setSec(i, k, { min: v })} /> : '—'}</td>
                    <td>{x.input === 'RANGE' ? <Num v={x.max} step={0.5} on={(v) => setSec(i, k, { max: v })} /> : '—'}</td>
                    <td>{x.input === 'LOV' ? <input className="input !py-1" defaultValue={lovText(x)} onBlur={(e) => setSec(i, k, { values: parseLov(e.target.value) })} /> : <span className="text-xs text-slate-400">—</span>}</td>
                    <td className="w-24"><Num v={x.weight} min={0} on={(v) => setSec(i, k, { weight: v })} /></td>
                    <td><button type="button" className="text-red-600" onClick={() => setSkill(i, { sections: s.sections.filter((_, j) => j !== k) })}>×</button></td>
                  </tr>))}</tbody></table>
              <button type="button" className="btn btn-sm mt-1" onClick={() => setSkill(i, { sections: [...s.sections, { key: key('s'), name: 'Section', input: 'RANGE', min: 0, max: 10, weight: 0, values: [] }] })}>+ Section</button>
              <div className="mt-3 flex flex-wrap items-end gap-3 rounded bg-slate-50 p-2 text-sm">
                <label className="flex items-center gap-1"><input type="checkbox" checked={s.negative.enabled} onChange={(e) => setSkill(i, { negative: { ...s.negative, enabled: e.target.checked } })} /> Negative marks for this skill</label>
                {s.negative.enabled && <>
                  <label className="w-28">Min<Num v={s.negative.min} step={0.5} min={0} on={(v) => setSkill(i, { negative: { ...s.negative, min: v } })} /></label>
                  <label className="w-28">Max<Num v={s.negative.max} step={0.5} min={0} on={(v) => setSkill(i, { negative: { ...s.negative, max: v } })} /></label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={s.negative.reason_required} onChange={(e) => setSkill(i, { negative: { ...s.negative, reason_required: e.target.checked } })} /> Reason (from the list) required</label>
                </>}
              </div>
            </div>))}</div>
        </div>
      )}

      {sparring && (
        <div className="card" data-sparring>
          <h2 className="h2 mb-1">Sparring</h2>
          <p className="mb-3 text-sm text-slate-500">Two participants, one colour each. Points of the regular rounds are added up; extra rounds are used only when the bout is tied, then the tie-break decides.</p>
          <div className="mb-3 grid gap-3 sm:grid-cols-4">
            {sp.colors.map((col, i) => (
              <label key={i} className="text-sm">Colour {i + 1}
                <div className="flex gap-1"><input className="input !py-1" value={col.name} onChange={(e) => setSp({ colors: sp.colors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                  <input type="color" className="input !h-9 !w-12 !p-1" value={col.hex} onChange={(e) => setSp({ colors: sp.colors.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)) })} /></div></label>))}
            <label className="text-sm">Rest between rounds (m:ss)<Time sec={sp.rest_sec} on={(v) => setSp({ rest_sec: v })} /></label>
            <label className="text-sm">Extra time button on the clock (m:ss)<Time sec={sp.extra_time_sec} on={(v) => setSp({ extra_time_sec: v })} /></label>
            <label className="text-sm">Max points a round (0 = no limit)<Num v={sp.max_points_per_round} min={0} on={(v) => setSp({ max_points_per_round: v })} /></label>
          </div>
          <table className="tbl"><thead><tr><th>Round</th><th>Time (m:ss)</th><th>Extra round (only if tied)</th><th /></tr></thead>
            <tbody>{sp.rounds.map((r, i) => (
              <tr key={r.key}><td><input className="input !py-1" value={r.name} onChange={(e) => setRound(i, { name: e.target.value })} /></td>
                <td className="w-36"><Time sec={r.time_sec} on={(v) => setRound(i, { time_sec: v })} /></td>
                <td><input type="checkbox" checked={r.extra} onChange={(e) => setRound(i, { extra: e.target.checked })} /></td>
                <td><button type="button" className="text-red-600" onClick={() => setSp({ rounds: sp.rounds.filter((_, j) => j !== i) })}>×</button></td></tr>))}</tbody></table>
          <button type="button" className="btn btn-sm mt-1" onClick={() => setSp({ rounds: [...sp.rounds, { key: key('r'), name: `Round ${sp.rounds.length + 1}`, time_sec: 120, extra: false }] })}>+ Round</button>
          <div className="mt-3 grid gap-2 rounded bg-slate-50 p-2 text-sm sm:grid-cols-2">
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-1"><input type="checkbox" checked={sp.negative.enabled} onChange={(e) => setSp({ negative: { ...sp.negative, enabled: e.target.checked } })} /> Negative marks per round</label>
              {sp.negative.enabled && <>
                <label className="w-24">Max a round<Num v={sp.negative.max} step={0.5} min={0} on={(v) => setSp({ negative: { ...sp.negative, max: v } })} /></label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={sp.negative.reason_required} onChange={(e) => setSp({ negative: { ...sp.negative, reason_required: e.target.checked } })} /> Reason required</label>
              </>}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-1"><input type="checkbox" checked={sp.warnings.enabled} onChange={(e) => setSp({ warnings: { ...sp.warnings, enabled: e.target.checked } })} /> Count warnings</label>
              {sp.warnings.enabled && <label className="w-40">Disqualify after (0 = never)<Num v={sp.warnings.max} min={0} on={(v) => setSp({ warnings: { ...sp.warnings, max: v } })} /></label>}
            </div>
            <label className="flex items-center gap-1"><input type="checkbox" checked={sp.allow_sub} onChange={(e) => setSp({ allow_sub: e.target.checked })} /> Substitute (SUB card) may fight rounds – team competitions</label>
            <div>Disqualification at any round always needs a reason (Lookups › Competition – reasons for disqualification).</div>
          </div>
          <div className="mt-3 text-sm" data-tie-breaks>
            <div className="font-medium">If still tied after the extra rounds, decide by <span className="font-normal text-slate-500">(in this order; add methods in Lookups › Competition – how a tied bout is decided)</span></div>
            <div className="mt-1 flex flex-wrap gap-3">{tieBreaks.map((t) => (
              <label key={t.value} className="flex items-center gap-1"><input type="checkbox" checked={sp.tie_breaks.includes(t.value)}
                onChange={(e) => setSp({ tie_breaks: e.target.checked ? [...sp.tie_breaks, t.value] : sp.tie_breaks.filter((x) => x !== t.value) })} /> {t.label}
                {sp.tie_breaks.includes(t.value) && <span className="rounded bg-slate-200 px-1 text-xs">{sp.tie_breaks.indexOf(t.value) + 1}</span>}</label>))}</div>
          </div>
        </div>
      )}

      {process === 'SKILL_SPARRING' && (
        <div className="card" data-combine>
          <h2 className="h2 mb-1">Individual score in the sparring</h2>
          <p className="mb-2 text-sm text-slate-500">Everyone performs the skills above first; when that is over the fixtures are made by slot number. Each bout opens with the participant&apos;s individual score.</p>
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <label>Individual score in the bout<select className="input" value={cb.carry} onChange={(e) => setCb({ carry: e.target.value as 'ADD' | 'FACTOR' | 'NONE' })}>
              <option value="ADD">Opening marks as it is (e.g. 15 → 15)</option><option value="FACTOR">Opening marks × a factor</option><option value="NONE">Not carried (shown separately)</option></select></label>
            {cb.carry === 'FACTOR' && <label>Factor<Num v={cb.factor} step={0.05} min={0} on={(v) => setCb({ factor: v })} /></label>}
          </div>
        </div>
      )}

      {process === 'OPTION' && (
        <div className="card" data-combine>
          <h2 className="h2 mb-1">How participants compete</h2>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <label className="flex items-start gap-2"><input type="radio" name="_mode" checked={cb.mode === 'CHOOSE'} onChange={() => setCb({ mode: 'CHOOSE' })} />
              <span><b>Choose one way</b> – each participant competes either on skill(s) or in sparring, chosen at registration.</span></label>
            <label className="flex items-start gap-2"><input type="radio" name="_mode" checked={cb.mode === 'SEQUENCE'} onChange={() => setCb({ mode: 'SEQUENCE' })} />
              <span><b>Both, one after the other</b> – e.g. War Silambam first, then the fight; the first score is carried into the second.</span></label>
          </div>
          <label className="mt-2 flex items-center gap-1 text-sm"><input type="checkbox" checked={cb.multiple_skills} onChange={(e) => setCb({ multiple_skills: e.target.checked })} /> A participant may choose more than one skill</label>
          {cb.mode === 'SEQUENCE' && (
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
              <label>Comes first<select className="input" value={cb.first} onChange={(e) => setCb({ first: e.target.value as 'SKILL' | 'SPARRING' })}><option value="SKILL">Skill(s), then sparring</option><option value="SPARRING">Sparring, then skill(s)</option></select></label>
              <label>First score in the second process<select className="input" value={cb.carry} onChange={(e) => setCb({ carry: e.target.value as 'ADD' | 'FACTOR' | 'NONE' })}>
                <option value="ADD">Added as it is (e.g. 15 → +15)</option><option value="FACTOR">Added × a factor</option><option value="NONE">Not carried (separate)</option></select></label>
              {cb.carry === 'FACTOR' && <label>Factor<Num v={cb.factor} step={0.05} min={0} on={(v) => setCb({ factor: v })} /></label>}
              <p className="text-xs text-slate-500 sm:col-span-3">Example: a War Silambam score of {cb.carry === 'NONE' ? '15 is kept separate' : `15 starts the fight with ${cb.carry === 'FACTOR' ? Math.round(15 * cb.factor * 100) / 100 : 15} point(s)`}.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
