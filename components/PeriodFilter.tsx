import type { Period } from '@/lib/period';

/**
 * Academic Year and Month selects (plus a day for daily pages). Put inside a GET form with
 * <AutoSubmit />: changing the year lands on its current / first month, changing the month on
 * its current / first day.
 */
export function PeriodFilter({ p, day = false, allMonths = false, max }: { p: Period; day?: boolean; allMonths?: boolean; max?: string }) {
  return (
    <>
      <select name="ay" defaultValue={p.ay?.value} className="input w-auto" aria-label="Academic year">
        {p.years.map((y) => <option key={y.value} value={y.value}>{y.label}</option>)}
      </select>
      {/* key: a new year re-renders the month list with that year's months */}
      <select key={p.ay?.value} name="month" defaultValue={p.month ?? 'ALL'} className="input w-auto" aria-label="Month">
        {allMonths && <option value="ALL">All months</option>}
        {p.months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
      </select>
      {day && <input key={`${p.month}`} type="date" name="date" defaultValue={p.date} min={p.from} max={max && max < p.to ? max : p.to} className="input w-44" aria-label="Date" />}
    </>
  );
}
