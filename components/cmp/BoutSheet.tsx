'use client';
import { useState } from 'react';
import { skillMark, skillTotal, carried, type Skill, type Combine } from '@/lib/cmpConfig';

/*
 * Sparring score sheet (red v blue): carried skill score, points / negative marks (with reason) / warnings
 * per round (and per substitute round in team events), disqualification with reason, tie-break.
 * Totals update as you type; the server checks everything again when saving.
 */

type Opt = { value: string; label: string };
/** Option based: the skills a player may choose in the arena, and what was chosen / scored so far. */
export type OptionSetup = { skills: Skill[]; combine: Combine; total: 'SUM' | 'AVERAGE'; methods: Record<string, string[]>; scores: Record<string, string>; neg: Record<string, { neg: string; reason: string }> };
type Cell = { points: string; negative: string; reason: string; warnings: string };
type Side = { key: 'RED' | 'BLUE'; color: { name: string; hex: string }; name: string; detail: string; sub: string | null; carry: number; carryLabel: string | null;
  photo: string | null; teamName: string | null; teamLogo: string | null; form: number };

export function BoutSheet({ sides, rounds, allowSub, negative, warnings, initial, dq, dqReasonInit, tieInit, tieMethodInit, negReasons, dqReasons, tieBreaks, pointsStage, readOnly, announced, option }: {
  sides: Side[]; rounds: { key: string; name: string; extra: boolean }[]; allowSub: boolean; negative: { enabled: boolean; max: number; reason_required: boolean };
  warnings: { enabled: boolean; max: number }; initial: Record<string, Cell>; dq: string; dqReasonInit: string; tieInit: string; tieMethodInit: string;
  negReasons: Opt[]; dqReasons: Opt[]; tieBreaks: Opt[]; pointsStage: boolean; readOnly?: boolean; announced: string | null; option?: OptionSetup | null;
}) {
  const [cells, setCells] = useState<Record<string, Cell>>(initial);
  const [dqSide, setDq] = useState(dq);
  const [tie, setTie] = useState(tieInit);
  const k = (side: string, r: string, sub: string) => `${side}_${r}_${sub}`;
  const get = (key: string): Cell => cells[key] ?? { points: '', negative: '', reason: '', warnings: '' };
  const set = (key: string, p: Partial<Cell>) => setCells((c) => ({ ...c, [key]: { ...get(key), ...p } }));
  const subs = allowSub ? ['N', 'Y'] : ['N'];
  const n = (v: string) => (v === '' ? 0 : Number(v) || 0);
  // option based: competing method chosen in the arena, scored here
  const [methods, setMethods] = useState<Record<string, string[]>>(option?.methods ?? { RED: [], BLUE: [] });
  const [oscores, setOscores] = useState<Record<string, string>>(option?.scores ?? {});
  const [oneg, setOneg] = useState<Record<string, { neg: string; reason: string }>>(option?.neg ?? {});
  const optScore = (side: string) => {
    if (!option) return null;
    const ms = methods[side] ?? [];
    if (!ms.length) return 0;
    const marks: number[] = [];
    for (const key of ms) {
      const sk = option.skills.find((x) => x.key === key); if (!sk) continue;
      const sc = Object.fromEntries(sk.sections.map((x) => { const v = oscores[`${side}_${key}_${x.key}`]; return [x.key, v === undefined || v === '' ? null : Number(v)]; }));
      const m = skillMark(sk, sc, n(oneg[`${side}_${key}`]?.neg ?? ''));
      if (m === null) return null; marks.push(m);
    }
    return skillTotal({ skill_total: option.total }, marks);
  };
  const carryOf = (sd: Side) => (option ? (option.combine.carry === 'NONE' ? 0 : carried(option.combine, optScore(sd.key))) : sd.carry);
  const roundSum = (side: string, r: string) => subs.reduce((t, s) => { const c = get(k(side, r, s)); return t + n(c.points) - n(c.negative); }, 0);
  const regular = (sd: Side) => carryOf(sd) + rounds.filter((r) => !r.extra).reduce((t, r) => t + roundSum(sd.key, r.key), 0);
  const extras = (sd: Side) => rounds.filter((r) => r.extra).reduce((t, r) => t + roundSum(sd.key, r.key), 0);
  const warn = (sd: Side) => rounds.reduce((t, r) => t + subs.reduce((x, s) => x + n(get(k(sd.key, r.key, s)).warnings), 0), 0);
  const total = (sd: Side) => regular(sd) + extras(sd);
  const [R, B] = sides;
  const tied = !dqSide && regular(R) === regular(B) && extras(R) === extras(B);
  const leader = dqSide ? (dqSide === 'RED' ? B : R) : total(R) === total(B) ? null : total(R) > total(B) ? R : B;
  const dis = readOnly;
  // winning chance (an estimate): the current lead weighed against the rounds still to fight, plus earlier wins in this category
  const played = (r: { key: string }) => sides.some((sd) => subs.some((x) => { const c = get(k(sd.key, r.key, x)); return c.points !== '' || c.negative !== ''; }));
  const left = rounds.filter((r) => !r.extra && !played(r)).length;
  const diff = total(R) - total(B) + 0.5 * (R.form - B.form);
  const pRed = dqSide ? (dqSide === 'RED' ? 0 : 100) : Math.round(100 / (1 + Math.exp(-diff / (1.5 + 2 * left))));
  const lead = Math.abs(Math.round((total(R) - total(B)) * 100) / 100);

  const head = (sd: Side) => (
    <th key={sd.key} style={{ background: sd.color.hex, color: '#fff', textTransform: 'none', letterSpacing: 0 }}>
      <div className="flex items-center justify-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {sd.photo ? <img src={sd.photo} alt="" className="h-16 w-16 rounded-full border-2 border-white object-cover" data-photo /> : sd.teamLogo ? null : <span className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-white/70 text-xl font-bold" style={{ color: '#fff' }}>{sd.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {sd.teamLogo && <img src={sd.teamLogo} alt="" className="h-16 w-16 rounded bg-white object-contain p-0.5" data-team-logo />}
        <div className="text-left">
          <div className="text-lg font-bold uppercase" style={{ color: '#fff' }}>{sd.color.name}</div><div className="text-base font-semibold" style={{ color: '#fff' }}>{sd.name}</div>
          {sd.teamName && sd.teamName !== sd.name && <div className="text-sm font-medium" style={{ color: '#fff' }}>{sd.teamName}</div>}
        </div>
      </div>
      <div className="text-xs" style={{ color: 'rgba(255,255,255,.9)' }}>{sd.detail}</div>
      {sd.sub && <div className="text-xs" style={{ color: 'rgba(255,255,255,.9)' }}>SUB: {sd.sub}</div>}
    </th>
  );
  return (
    <div className="space-y-3" data-bout-sheet>
      {option && (
        <div className="grid gap-3 md:grid-cols-2" data-methods>
          {sides.map((sd) => {
            const chosen = methods[sd.key] ?? [];
            const pick = (key: string, on: boolean) => setMethods((m) => ({ ...m, [sd.key]: option.combine.multiple_skills ? (on ? [...(m[sd.key] ?? []), key] : (m[sd.key] ?? []).filter((x) => x !== key)) : (on ? [key] : []) }));
            return (
              <div key={sd.key} className="rounded-lg border-2 p-3" style={{ borderColor: sd.color.hex }} data-method-side={sd.key}>
                <div className="mb-2 text-sm font-semibold" style={{ color: sd.color.hex }}>{sd.color.name} – {sd.name}: competing method</div>
                <div className="mb-2 flex flex-wrap gap-3 text-sm">
                  {option.skills.map((sk) => <label key={sk.key} className="flex items-center gap-1"><input type={option.combine.multiple_skills ? 'checkbox' : 'radio'} name={`m_${sd.key}`} value={sk.key} disabled={dis}
                    checked={chosen.includes(sk.key)} onChange={(e) => pick(sk.key, e.target.checked)} />{sk.name}</label>)}
                  {option.combine.mode === 'CHOOSE' && <label className="flex items-center gap-1"><input type="radio" name={option.combine.multiple_skills ? `_none_${sd.key}` : `m_${sd.key}`} value="" disabled={dis} checked={!chosen.length} onChange={() => setMethods((m) => ({ ...m, [sd.key]: [] }))} />Sparring only</label>}
                </div>
                {chosen.map((key) => { const sk = option.skills.find((x) => x.key === key); if (!sk) return null; const ng = oneg[`${sd.key}_${key}`] ?? { neg: '', reason: '' }; return (
                  <div key={key} className="mb-2 rounded bg-slate-50 p-2 text-sm">
                    <div className="mb-1 font-medium">{sk.name} <span className="font-normal text-slate-500">/ {sk.max_marks}</span></div>
                    <div className="flex flex-wrap items-end gap-2">
                      {sk.sections.map((x) => { const nm = `bs_${sd.key}_${key}_${x.key}`; const v = oscores[`${sd.key}_${key}_${x.key}`] ?? ''; return (
                        <label key={x.key} className="text-xs">{x.name}{x.input === 'LOV'
                          ? <select name={nm} value={v} disabled={dis} onChange={(e) => setOscores((o) => ({ ...o, [`${sd.key}_${key}_${x.key}`]: e.target.value }))} className="input !w-32 !py-1"><option value="">—</option>{x.values.map((lv) => <option key={lv.label} value={lv.value}>{lv.label}</option>)}</select>
                          : <input name={nm} type="number" step="0.5" min={x.min} max={x.max} value={v} disabled={dis} onChange={(e) => setOscores((o) => ({ ...o, [`${sd.key}_${key}_${x.key}`]: e.target.value }))} className="input !w-20 !py-1" placeholder={`${x.min}–${x.max}`} />}</label>); })}
                      {sk.negative.enabled && <label className="text-xs">Negative<input name={`bn_${sd.key}_${key}`} type="number" step="0.5" min={0} max={sk.negative.max} value={ng.neg} disabled={dis} onChange={(e) => setOneg((o) => ({ ...o, [`${sd.key}_${key}`]: { ...ng, neg: e.target.value } }))} className="input !w-16 !py-1" /></label>}
                      {sk.negative.enabled && n(ng.neg) > 0 && <select name={`bnr_${sd.key}_${key}`} value={ng.reason} disabled={dis} required={sk.negative.reason_required} onChange={(e) => setOneg((o) => ({ ...o, [`${sd.key}_${key}`]: { ...ng, reason: e.target.value } }))} className="input !w-44 !py-1 text-xs"><option value="">— reason —</option>{negReasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>}
                    </div>
                  </div>); })}
              </div>
            );
          })}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="tbl text-center">
          <thead><tr><th className="w-48 text-left">Round</th>{sides.map(head)}</tr></thead>
          <tbody>
            {sides.some((s) => s.carryLabel) && <tr className="bg-slate-50"><td className="text-left font-medium">{sides[0].carryLabel ?? sides[1].carryLabel} (carried)</td>{sides.map((s) => <td key={s.key} className="font-semibold">{s.carry}</td>)}</tr>}
            {option && <tr className="bg-slate-50" data-method-row><td className="text-left font-medium">Competing method{option.combine.carry === 'NONE' ? ' (not added)' : ''}</td>{sides.map((sd) => { const v = optScore(sd.key); return (
              <td key={sd.key}><div className="text-sm">{(methods[sd.key] ?? []).map((m) => option.skills.find((x) => x.key === m)?.name).join(' + ') || <span className="text-slate-400">{option.combine.mode === 'CHOOSE' ? 'sparring only' : 'not chosen yet'}</span>}</div>
                <div className="font-semibold">{v === null ? '…' : carryOf(sd)}</div></td>); })}</tr>}
            {rounds.map((r) => subs.map((sub) => (
              <tr key={`${r.key}${sub}`} className={r.extra ? 'bg-amber-50/60' : ''} data-round={`${r.key}_${sub}`}>
                <td className="text-left font-medium">{r.name}{sub === 'Y' ? ' (Sub)' : ''}{r.extra && <span className="ml-1 text-xs text-amber-700">only if tied</span>}</td>
                {sides.map((sd) => {
                  const key = k(sd.key, r.key, sub); const c = get(key);
                  return (
                    <td key={sd.key}>
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        <input name={`p_${key}`} type="number" min={0} step="0.5" value={c.points} disabled={dis} onChange={(e) => set(key, { points: e.target.value })} className="input !w-20 !py-1 text-center font-semibold" placeholder="pts" />
                        {negative.enabled && <input name={`n_${key}`} type="number" min={0} max={negative.max || undefined} step="0.5" value={c.negative} disabled={dis} onChange={(e) => set(key, { negative: e.target.value })} className="input !w-16 !py-1 text-center text-red-700" placeholder="−" title="Negative marks" />}
                        {warnings.enabled && <input name={`w_${key}`} type="number" min={0} value={c.warnings} disabled={dis} onChange={(e) => set(key, { warnings: e.target.value })} className="input !w-14 !py-1 text-center" placeholder="W" title="Warnings" />}
                      </div>
                      {negative.enabled && n(c.negative) > 0 && (
                        <select name={`nr_${key}`} value={c.reason} disabled={dis} required={negative.reason_required} onChange={(e) => set(key, { reason: e.target.value })} className={`input mt-1 !py-0.5 text-xs ${negative.reason_required && !c.reason ? 'border-red-400' : ''}`}>
                          <option value="">— reason —</option>{negReasons.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
                    </td>
                  );
                })}
              </tr>
            )))}
            {warnings.enabled && <tr><td className="text-left text-sm">Warnings{warnings.max ? ` (disqualified at ${warnings.max})` : ''}</td>{sides.map((s) => <td key={s.key} className={warnings.max && warn(s) >= warnings.max ? 'font-bold text-red-600' : ''}>{warn(s)}</td>)}</tr>}
            <tr className="text-lg font-bold"><td className="text-left">Total</td>{sides.map((s) => <td key={s.key} style={{ color: s.color.hex }} data-total={s.key}>{total(s)}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded border border-slate-200 p-3 text-sm">
          <div className="mb-1 font-medium">Disqualified</div>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1"><input type="radio" name="dq_side" value="" checked={!dqSide} disabled={dis} onChange={() => setDq('')} /> No one</label>
            {sides.map((s) => <label key={s.key} className="flex items-center gap-1"><input type="radio" name="dq_side" value={s.key} checked={dqSide === s.key} disabled={dis} onChange={() => setDq(s.key)} /> {s.color.name} – {s.name}</label>)}
          </div>
          {dqSide && <select name="dq_reason" defaultValue={dqReasonInit} disabled={dis} className="input mt-2" required><option value="">— reason (required) —</option>{dqReasons.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}
        </div>
        <div className="rounded border border-slate-200 p-3 text-sm">
          {tied && left === 0 && !announced ? <>
            <div className="mb-1 font-medium">{pointsStage ? 'Tied – a draw, unless decided:' : 'Tied after all rounds – decide by:'}</div>
            <select name="tie_method" defaultValue={tieMethodInit || tieBreaks[0]?.value} disabled={dis} className="input mb-2">{tieBreaks.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <div className="flex flex-wrap gap-3">
              {pointsStage && <label className="flex items-center gap-1"><input type="radio" name="tie_winner" value="" checked={!tie} disabled={dis} onChange={() => setTie('')} /> Draw</label>}
              {sides.map((s) => <label key={s.key} className="flex items-center gap-1"><input type="radio" name="tie_winner" value={s.key} checked={tie === s.key} disabled={dis} onChange={() => setTie(s.key)} /> {s.color.name} won (e.g. the toss)</label>)}
            </div>
          </> : <div className="text-base" data-lead>{announced ? <>Winner: <b>{announced}</b></> : leader ? <>Lead by: <b style={{ color: leader.color.hex }}>{leader.name}</b>{dqSide ? ' (opponent disqualified)' : ` (+${lead})`}</> : 'Level – no one leads'}</div>}
        </div>
      </div>
      <div className="rounded border border-slate-200 p-3 text-sm" data-chance>
        <div className="mb-1 flex justify-between font-medium"><span style={{ color: R.color.hex }}>{R.name} {pRed}%</span><span className="text-xs font-normal text-slate-500">winning chance (estimate)</span><span style={{ color: B.color.hex }}>{100 - pRed}% {B.name}</span></div>
        <div className="flex h-3 overflow-hidden rounded-full"><div style={{ width: `${pRed}%`, background: R.color.hex }} /><div style={{ width: `${100 - pRed}%`, background: B.color.hex }} /></div>
        <div className="mt-1 text-xs text-slate-500">From the current score, the {left} regular round(s) still to fight{R.form || B.form ? ' and earlier wins in this category' : ''}.</div>
      </div>
      {!dis && (
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn">Save scores</button>
          <button name="announce" value="1" className="btn btn-primary" data-announce
            onClick={(e) => {
              const stop = (msg: string) => { e.preventDefault(); alert(msg); };
              if (option) for (const sd of sides) {
                if (!(methods[sd.key] ?? []).length && option.combine.mode !== 'CHOOSE') return stop(`${sd.color.name} – ${sd.name}: choose the competing method (the skill shown) first.`);
                if (optScore(sd.key) === null) return stop(`${sd.color.name} – ${sd.name}: score every section of the chosen skill first.`);
              }
              if (tied && !tie && !pointsStage) stop('The bout is tied – choose who won the tie-break (e.g. the toss) first.');
            }}>Announce winner</button>
        </div>
      )}
    </div>
  );
}
