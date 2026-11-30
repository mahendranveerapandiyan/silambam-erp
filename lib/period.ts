import 'server-only';
import { sql } from './db';
import { todayISO, monthEndISO } from './util';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Months (YYYY-MM) from one date to another. */
export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  for (let i = 0; i < 240; i++) { const k = `${y}-${String(m).padStart(2, '0')}`; if (k > end) break; out.push(k); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

export type Period = {
  years: { value: string; label: string; start: string; end: string }[];
  ay: { value: string; label: string; start: string; end: string } | null;
  months: { value: string; label: string }[];
  /** YYYY-MM, or null for "all months" (when allowed) */
  month: string | null;
  /** first and last day of the chosen month (or of the year for all months), clipped to the year */
  from: string; to: string;
  /** daily pages: the chosen day inside the month */
  date: string;
};

/**
 * Academic year → month (→ day) filter. The month wins over a stale date and the year over a
 * stale month, so changing a higher level always lands inside it (today if it is inside, else the
 * first day). Without parameters: the year and month of today.
 */
export async function resolvePeriod(enterpriseId: string, sp: Record<string, any>, opts: { allMonths?: boolean; defaultAll?: boolean; maxDate?: string } = {}): Promise<Period> {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as string | undefined;
  const today = todayISO();
  const years = (await sql`select id, name, start_date, end_date from academic_year where enterprise_id = ${enterpriseId} order by start_date desc`)
    .map((y) => ({ value: String(y.id), label: y.name as string, start: y.start_date as string, end: y.end_date as string }));
  const spDate = one(sp.date), spMonth = one(sp.month), spAy = one(sp.ay);
  const pivot = spDate ?? (spMonth && spMonth !== 'ALL' ? `${spMonth}-01` : today);
  const ay = years.find((y) => y.value === spAy) ?? years.find((y) => pivot >= y.start && pivot <= y.end) ?? years.find((y) => today >= y.start && today <= y.end) ?? years[0] ?? null;
  const months = ay ? monthsBetween(ay.start, ay.end).map((m) => ({ value: m, label: monthLabel(m) })) : [];
  const inAy = (m: string | undefined) => !!m && months.some((x) => x.value === m);
  let month: string | null;
  if (opts.allMonths && (spMonth === 'ALL' || (!spMonth && !spDate && opts.defaultAll))) month = null;
  else if (inAy(spMonth)) month = spMonth!;
  else if (inAy(spDate?.slice(0, 7))) month = spDate!.slice(0, 7);
  else if (inAy(today.slice(0, 7))) month = today.slice(0, 7);
  else month = months[0]?.value ?? today.slice(0, 7);
  const clip = (d: string) => (ay ? (d < ay.start ? ay.start : d > ay.end ? ay.end : d) : d);
  const from = month ? clip(`${month}-01`) : ay?.start ?? today;
  const to = month ? clip(monthEndISO(`${month}-01`)) : ay?.end ?? today;
  let date = spDate && spDate >= from && spDate <= to ? spDate : today >= from && today <= to ? today : from;
  if (opts.maxDate && date > opts.maxDate) date = opts.maxDate < from ? from : opts.maxDate;
  return { years, ay, months, month, from, to, date };
}
