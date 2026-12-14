import Link from 'next/link';
import type { Row } from '@/lib/db';
import { addDays, fmtDate } from '@/lib/util';

const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Colour of an entry by its type (holidays red). */
export function eventColor(ev: Row) {
  if (ev.status_code === 'CANCELLED') return 'bg-slate-100 text-slate-500 line-through border-slate-200';
  if (ev.type_tag === 'HOLIDAY') return 'bg-red-50 text-red-800 border-red-200';
  switch (ev.event_type_code) {
    case 'EXAM': return 'bg-purple-50 text-purple-800 border-purple-200';
    case 'COMPETITION': return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'PARENTS_MEETING': case 'STAFF_MEETING': return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'CELEBRATION': return 'bg-pink-50 text-pink-800 border-pink-200';
    default: return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
}

export const monthBounds = (m: string) => {
  const first = `${m}-01`;
  const dow = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const gridStart = addDays(first, -dow);
  const next = new Date(`${first}T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1);
  const last = addDays(next.toISOString().slice(0, 10), -1);
  const tail = 6 - ((new Date(`${last}T00:00:00Z`).getUTCDay() + 6) % 7);
  return { first, last, gridStart, gridEnd: addDays(last, tail), prev: shiftMonth(m, -1), next: shiftMonth(m, 1) };
};
const shiftMonth = (m: string, n: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
export const timeText = (ev: Row) => (ev.start_time ? `${String(ev.start_time).slice(0, 5)}${ev.end_time ? `–${String(ev.end_time).slice(0, 5)}` : ''}` : 'All day');
export const whenText = (ev: Row) => `${ev.start_date === ev.end_date ? fmtDate(ev.start_date) : `${fmtDate(ev.start_date)} – ${fmtDate(ev.end_date)}`} · ${timeText(ev)}`;

/** Month grid with the entries of each day; a click opens the entry (?e=). */
export function CalendarMonth({ month, events, base, today, extra = {} }: { month: string; events: Row[]; base: string; today: string; extra?: Record<string, string> }) {
  const b = monthBounds(month);
  const href = (p: Record<string, string>) => `${base}?${new URLSearchParams({ ...extra, ...p })}`;
  const days: string[] = [];
  for (let d = b.gridStart; d <= b.gridEnd; d = addDays(d, 1)) days.push(d);
  return (
    <div className="card overflow-x-auto" data-calendar>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link href={href({ m: b.prev })} className="btn btn-sm" aria-label="Previous month">‹</Link>
        <h2 className="h2 mb-0 min-w-44 text-center">{MON[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}</h2>
        <Link href={href({ m: b.next })} className="btn btn-sm" aria-label="Next month">›</Link>
        {today.slice(0, 7) !== month && <Link href={href({ m: today.slice(0, 7) })} className="btn btn-sm">Today</Link>}
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          {[['Holiday', 'bg-red-50 border-red-200'], ['Event', 'bg-emerald-50 border-emerald-200'], ['Exam', 'bg-purple-50 border-purple-200'], ['Competition', 'bg-amber-50 border-amber-200'], ['Meeting', 'bg-sky-50 border-sky-200']].map(([l, c]) =>
            <span key={l} className="flex items-center gap-1"><span className={`inline-block h-3 w-3 rounded border ${c}`} />{l}</span>)}
        </div>
      </div>
      <div className="grid min-w-[42rem] grid-cols-7 border-l border-t border-slate-200 text-sm">
        {DOW.map((d) => <div key={d} className="border-b border-r border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold uppercase text-slate-500">{d}</div>)}
        {days.map((d) => {
          const list = events.filter((e) => e.start_date <= d && e.end_date >= d);
          const inMonth = d.slice(0, 7) === month;
          const holiday = list.some((e) => e.type_tag === 'HOLIDAY' && e.status_code === 'ACTIVE');
          return (
            <div key={d} className={`min-h-24 border-b border-r border-slate-200 p-1 ${inMonth ? '' : 'bg-slate-50/60 text-slate-400'} ${holiday ? 'bg-red-50/40' : ''}`} data-day={d}>
              <div className={`mb-1 text-right text-xs ${d === today ? 'font-bold' : ''}`}><span className={d === today ? 'rounded-full bg-sky-600 px-1.5 py-0.5 text-white' : ''}>{Number(d.slice(8))}</span></div>
              <div className="space-y-0.5">{list.slice(0, 3).map((e) => (
                <Link key={e.id} href={e.link ?? href({ m: month, e: String(e.id) })} className={`block truncate rounded border px-1 text-[11px] leading-5 ${eventColor(e)}`} title={`${e.exam_id ? 'Exam: ' : ''}${e.title} · ${whenText(e)}`} data-event-chip={e.exam_id ? 'exam' : 'event'}>
                  {e.start_time && e.start_date === d ? `${String(e.start_time).slice(0, 5)} ` : ''}{e.title}
                </Link>))}
                {list.length > 3 && <div className="text-[11px] text-slate-500">+{list.length - 3} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The month's entries as a list. */
export function Agenda({ events, base, month, selected, extra = {} }: { events: Row[]; base: string; month: string; selected?: string | null; extra?: Record<string, string> }) {
  return (
    <div className="card" data-agenda>
      <h2 className="h2">This month</h2>
      {!events.length && <p className="muted">Nothing on the calendar this month.</p>}
      <ul className="divide-y divide-slate-100">{events.map((e) => (
        <li key={e.id} className={`py-2 ${String(e.id) === selected ? 'bg-sky-50' : ''}`}>
          <Link href={e.link ?? `${base}?${new URLSearchParams({ ...extra, m: month, e: String(e.id) })}`} className="flex flex-wrap items-center gap-2" data-agenda-item={e.exam_id ? 'exam' : 'event'}>
            <span className={`rounded border px-1.5 text-xs ${eventColor(e)}`}>{e.type_tag === 'HOLIDAY' ? 'Holiday' : e.exam_id ? `Exam${e.exam_status === 'DRAFT' ? ' (draft)' : e.exam_status === 'PUBLISHED' ? ' · results out' : ''}` : e.type_name ?? e.event_type_code}</span>
            <span className={`font-medium ${e.status_code === 'CANCELLED' ? 'line-through text-slate-400' : ''}`}>{e.title}</span>
            <span className="text-sm text-slate-500">{whenText(e)}</span>
            {e.status_code === 'CANCELLED' && <span className="text-xs font-semibold text-red-700">cancelled</span>}
          </Link>
        </li>))}</ul>
    </div>
  );
}
