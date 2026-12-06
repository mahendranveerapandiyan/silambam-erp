'use client';
import { useEffect, useRef, useState } from 'react';

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`), day = x.getUTCDate();
  x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x.toISOString().slice(0, 10);
};
/** Same rule as lib/separation periodEnd: the period includes its first day. */
export const periodEnd = (start: string, value: number, unit: string) =>
  !start || !(value > 0) ? '' : unit === 'MONTHS' ? addDays(addMonths(start, value), -1) : addDays(start, value - 1);
const fmt = (d: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-') : '');

/**
 * A period (number + days / months) counted from a date field of the same form, with the end date
 * worked out and still editable (e.g. probation end, last working date).
 * startName: the form field the period starts from; it is watched for changes.
 */
export function PeriodCalc({ startName, start: start0 = '', prefix, value: v0 = '', unit: u0 = 'DAYS', end: e0, periodLabel, endLabel, endName, lockPeriod = false, required = false, endMin }: {
  startName: string; start?: string; prefix: string; value?: string | number | null; unit?: string | null; end?: string | null;
  periodLabel: string; endLabel: string; endName: string; lockPeriod?: boolean; required?: boolean; endMin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState(start0);
  const [value, setValue] = useState(v0 == null ? '' : String(v0));
  const [unit, setUnit] = useState(u0 || 'DAYS');
  const calc = periodEnd(start, Number(value), unit);
  const [end, setEnd] = useState(e0 ?? calc);
  const [touched, setTouched] = useState(!!e0 && e0 !== calc);
  // follow the start date field of the form
  useEffect(() => {
    const form = ref.current?.closest('form');
    const el = form?.querySelector<HTMLInputElement>(`[name="${startName}"]`);
    if (!el) return;
    if (el.value) setStart(el.value);
    const h = () => setStart(el.value);
    el.addEventListener('change', h); el.addEventListener('input', h);
    return () => { el.removeEventListener('change', h); el.removeEventListener('input', h); };
  }, [startName]);
  // a new period / start recalculates the end date unless it was typed in
  useEffect(() => { if (!touched) setEnd(calc); }, [calc, touched]);
  return (
    <div ref={ref} className="contents" data-period={prefix}>
      <label className="block"><span className="label">{periodLabel}</span>
        <div className="flex gap-2">
          <input type="number" min={0} max={3650} step={1} name={`${prefix}_value`} value={value} readOnly={lockPeriod} onChange={(e) => setValue(e.target.value)}
            className={`input w-24 ${lockPeriod ? 'bg-slate-50' : ''}`} aria-label={`${periodLabel} value`} />
          {lockPeriod
            ? <><input type="hidden" name={`${prefix}_unit`} value={unit} /><input value={unit === 'MONTHS' ? 'Months' : 'Days'} readOnly className="input w-28 bg-slate-50" /></>
            : <select name={`${prefix}_unit`} value={unit} onChange={(e) => setUnit(e.target.value)} className="input w-28" aria-label={`${periodLabel} unit`}>
                <option value="DAYS">Days</option><option value="MONTHS">Months</option></select>}
        </div>
      </label>
      <label className="block"><span className="label">{endLabel}{required ? ' *' : ''}</span>
        <input type="date" name={endName} value={end} min={endMin ?? start ?? undefined} required={required}
          onChange={(e) => { setEnd(e.target.value); setTouched(e.target.value !== calc); }} className="input" aria-label={endLabel} />
        <span className="mt-0.5 block text-xs text-slate-500" data-calc={calc}>
          {calc ? <>Calculated: <b>{fmt(calc)}</b>{touched && end !== calc && <> · changed · <button type="button" className="link" onClick={() => { setEnd(calc); setTouched(false); }}>use calculated</button></>}</> : 'Enter the period to calculate'}
        </span>
      </label>
    </div>
  );
}
