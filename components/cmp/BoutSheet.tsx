'use client';
import { useState } from 'react';

/*
 * Sparring score sheet (red v blue): carried skill score, points / negative marks (with reason) / warnings
 * per round (and per substitute round in team events), disqualification with reason, tie-break.
 * Totals update as you type; the server checks everything again when saving.
 */

type Opt = { value: string; label: string };
type Cell = { points: string; negative: string; reason: string; warnings: string };
type Side = { key: 'RED' | 'BLUE'; color: { name: string; hex: string }; name: string; detail: string; sub: string | null; carry: number; carryLabel: string | null };

export function BoutSheet({ sides, rounds, allowSub, negative, warnings, initial, dq, dqReasonInit, tieInit, tieMethodInit, negReasons, dqReasons, tieBreaks, pointsStage, readOnly }: {
  sides: Side[]; rounds: { key: string; name: string; extra: boolean }[]; allowSub: boolean; negative: { enabled: boolean; max: number; reason_required: boolean };
  warnings: { enabled: boolean; max: number }; initial: Record<string, Cell>; dq: string; dqReasonInit: string; tieInit: string; tieMethodInit: string;
  negReasons: Opt[]; dqReasons: Opt[]; tieBreaks: Opt[]; pointsStage: boolean; readOnly?: boolean;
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

  const head = (sd: Side) => (
    <th key={sd.key} style={{ background: sd.color.hex, color: '#fff', textTransform: 'none', letterSpacing: 0 }}>
      <div className="text-lg font-bold uppercase" style={{ color: '#fff' }}>{sd.color.name}</div><div className="text-base font-semibold" style={{ color: '#fff' }}>{sd.name}</div>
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
          {tied ? <>
            <div className="mb-1 font-medium">{pointsStage ? 'Tied – a draw, unless decided:' : 'Tied after all rounds – decide by:'}</div>
            <select name="tie_method" defaultValue={tieMethodInit || tieBreaks[0]?.value} disabled={dis} className="input mb-2">{tieBreaks.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <div className="flex flex-wrap gap-3">
              {pointsStage && <label className="flex items-center gap-1"><input type="radio" name="tie_winner" value="" checked={!tie} disabled={dis} onChange={() => setTie('')} /> Draw</label>}
              {sides.map((s) => <label key={s.key} className="flex items-center gap-1"><input type="radio" name="tie_winner" value={s.key} checked={tie === s.key} disabled={dis} required={!pointsStage} onChange={() => setTie(s.key)} /> {s.color.name} won (e.g. the toss)</label>)}
            </div>
          </> : <div className="text-base">{leader ? <>Winner: <b style={{ color: leader.color.hex }}>{leader.color.name} – {leader.name}</b>{dqSide ? ' (opponent disqualified)' : ''}</> : '—'}</div>}
        </div>
      </div>
    </div>
  );
}
