import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { examsFor, eventsFor, targetLabels } from '@/lib/calendar';
import { AdditionalValues } from '@/components/AdditionalFields';
import { todayISO } from '@/lib/util';
import { CalendarMonth, Agenda, monthBounds, whenText, eventColor } from '@/components/CalendarView';
import { type SP, s } from '@/components/ui';

/** Parents / students: holidays and events of their children's classes and the whole school. */
export default async function PortalCalendar({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_PORTAL_PRV');
  const sp = await searchParams;
  const today = todayISO();
  const month = /^\d{4}-\d{2}$/.test(s(sp.m) ?? '') ? s(sp.m)! : today.slice(0, 7);
  const b = monthBounds(month);
  const grid = [...(await eventsFor(u, b.gridStart, b.gridEnd)), ...(await examsFor(u, b.gridStart, b.gridEnd, { portal: true }))]
    .sort((x, y) => (x.start_date < y.start_date ? -1 : x.start_date > y.start_date ? 1 : 0));
  const inMonth = grid.filter((e) => e.start_date <= b.last && e.end_date >= b.first);
  const sel = s(sp.e) ? grid.find((e) => String(e.id) === s(sp.e)) ?? (await eventsFor(u, '1900-01-01', '2999-12-31', { includeCancelled: true })).find((e) => String(e.id) === s(sp.e)) : null;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-bold">Calendar</h1><Link href="/portal" className="btn">Back</Link></div>
      {sel && (
        <div className={`card border ${eventColor(sel)} !text-inherit`} data-event-detail>
          <div className="text-xs font-semibold uppercase">{sel.type_tag === 'HOLIDAY' ? 'Holiday' : sel.type_name}{sel.status_code === 'CANCELLED' && ' · cancelled'}</div>
          <h2 className="text-lg font-bold text-slate-900">{sel.title}</h2>
          <div className="text-sm text-slate-700">{whenText(sel)}{sel.location && ` · ${sel.location}`}</div>
          <div className="text-sm text-slate-700">For: {await targetLabels(sel.id)}</div>
          {sel.type_tag === 'HOLIDAY' && sel.status_code === 'ACTIVE' && <div className="text-sm text-red-800">No classes on these days.</div>}
          <AdditionalValues enterpriseId={u.enterpriseId} context="CALENDAR_EVENT" attributes={sel.attributes} className="text-sm text-slate-700" />
              {sel.description && <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{sel.description}</p>}
        </div>
      )}
      <CalendarMonth month={month} events={grid} base="/portal/calendar" today={today} />
      <Agenda events={inMonth} base="/portal/calendar" month={month} selected={sel ? String(sel.id) : null} />
    </div>
  );
}
