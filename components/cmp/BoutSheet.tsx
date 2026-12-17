'use client';
import { useState } from 'react';

/*
 * Sparring score sheet (red v blue): carried skill score, points / negative marks (with reason) / warnings
 * per round (and per substitute round in team events), disqualification with reason, tie-break.
 * Totals update as you type; the server checks everything again when saving.
 */

type Opt = { value: string; label: string };
type Cell = { points: string; negative: string; reason: string; warnings: string };
type Side = { key: 'RED' | 'BLUE'; color: { name: string; hex: string }; name: string; detail: string; sub: string | null; carry: number; carryLabel: string | null;
  photo: string | null; teamName: string | null; teamLogo: string | null; form: number };

export function BoutSheet({ sides, rounds, allowSub, negative, warnings, initial, dq, dqReasonInit, tieInit, tieMethodInit, negReasons, dqReasons, tieBreaks, pointsStage, readOnly, announced }: {
  sides: Side[]; rounds: { key: string; name: string; extra: boolean }[]; allowSub: boolean; negative: { enabled: boolean; max: number; reason_required: boolean };
  warnings: { enabled: boolean; max: number }; initial: Record<string, Cell>; dq: string; dqReasonInit: string; tieInit: string; tieMethodInit: string;
  negReasons: Opt[]; dqReasons: Opt[]; tieBreaks: Opt[]; pointsStage: boolean; readOnly?: boolean; announced: string | null;
}) {
  const [cells, setCells] = useState<Record<string, Cell>>(initial);
  const [dqSide, setDq] = useState(dq);
  const [tie, setTie] = useState(tieInit);
  const k = (side: string, r: string, sub: string) => `${side}_${r}_${sub}`;
  const get = (key: string): Cell => cells[key] ?? { points: '', negative: '', reason: '', warnings: '' };
  const set = (key: string, p: Partial<Cell>) => setCells((c) => ({ ...c, [key]: { ...get(key), ...p } }));
  const subs = allowSub ? ['N', 'Y'] : ['N'];
  const n = (v: string) => (v === '' ? 0 : Number(v) || 0);
  const roundSum = (side: string, r: string) => subs.reduce((t, s) => { const c = get(k(side, r, s)); return t + n(c.points) - n(c.negative); }, 0);
  const regular = (sd: Side) => sd.carry + rounds.filter((r) => !r.extra).reduce((t, r) => t + roundSum(sd.key, r.key), 0);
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
      <div className="overflow-x-auto">
        <table className="tbl text-center">
          <thead><tr><th className="w-48 text-left">Round</th>{sides.map(head)}</tr></thead>
          <tbody>
            {sides.some((s) => s.carryLabel) && <tr className="bg-slate-50"><td className="text-left font-medium">{sides[0].carryLabel ?? sides[1].carryLabel} (carried)</td>{sides.map((s) => <td key={s.key} className="font-semibold">{s.carry}</td>)}</tr>}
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
            onClick={(e) => { if (tied && !tie && !pointsStage) { e.preventDefault(); alert('The bout is tied – choose who won the tie-break (e.g. the toss) first.'); } }}>Announce winner</button>
        </div>
      )}
    </div>
  );
}
