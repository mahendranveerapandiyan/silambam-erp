import type { DateRange } from '@/lib/period';

/** From / To dates for a GET filter form (use with <AutoSubmit />). */
export function DateRangeFilter({ r, max }: { r: DateRange; max?: string }) {
  return (
    <>
      <label className="flex items-center gap-1 text-sm"><span className="text-slate-600">From</span>
        <input type="date" name="from" defaultValue={r.from} max={max ?? undefined} className="input w-44" aria-label="From date" /></label>
      <label className="flex items-center gap-1 text-sm"><span className="text-slate-600">To</span>
        <input type="date" name="to" defaultValue={r.to} min={r.from} max={max ?? undefined} className="input w-44" aria-label="To date" /></label>
    </>
  );
}

/** One date for daily pages. */
export function DayFilter({ date, max }: { date: string; max?: string }) {
  return <label className="flex items-center gap-1 text-sm"><span className="text-slate-600">Date</span>
    <input type="date" name="date" defaultValue={date} max={max ?? undefined} className="input w-44" aria-label="Date" /></label>;
}
