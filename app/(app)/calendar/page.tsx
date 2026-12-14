import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { examsFor, eventsFor, viewerScope, targetLabels, canManage, isAllAccess } from '@/lib/calendar';
import { AdditionalValues } from '@/components/AdditionalFields';
import { todayISO, fmtDateTime } from '@/lib/util';
import { CalendarMonth, Agenda, monthBounds, whenText, eventColor } from '@/components/CalendarView';
import { PageHeader, Flash, Back, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { cancelEvent, deleteEvent, resendEvent } from './actions';

/** Calendar of holidays and events: month view, this month's list and the chosen entry. */
export default async function Calendar({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_CALENDAR_PRV');
  const sp = await searchParams;
  const today = todayISO();
  const month = /^\d{4}-\d{2}$/.test(s(sp.m) ?? '') ? s(sp.m)! : today.slice(0, 7);
  const b = monthBounds(month);
  const manage = canManage(u);
  const scope = await viewerScope(u);
  // calendar entries and the exams of the same days
  const grid = [...(await eventsFor(u, b.gridStart, b.gridEnd, { includeCancelled: manage, scope })), ...(await examsFor(u, b.gridStart, b.gridEnd, { scope }))]
    .sort((x, y) => (x.start_date < y.start_date ? -1 : x.start_date > y.start_date ? 1 : 0));
  const inMonth = grid.filter((e) => e.start_date <= b.last && e.end_date >= b.first);
  const sel = s(sp.e) ? grid.find((e) => String(e.id) === s(sp.e)) ?? (await eventsFor(u, '1900-01-01', '2999-12-31', { includeCancelled: manage, scope })).find((e) => String(e.id) === s(sp.e)) : null;
  const mayEdit = sel && manage && (isAllAccess(u) || String(sel.created_by_user_id) === String(u.id));
  const back = `/calendar?m=${month}${sel ? `&e=${sel.id}` : ''}`;
  return (
    <div className="max-w-7xl">
      <PageHeader title="Calendar" subtitle="Holidays, events and exams. The people each holiday / event is for are told on saving, and reminded before it; exams come from Exams."
        actions={manage ? <Link href={`/calendar/new?d=${month === today.slice(0, 7) ? today : `${month}-01`}`} className="btn btn-primary">+ Holiday / Event</Link> : undefined} />
      <Flash sp={sp} />
      {sel && (
        <div className={`card mb-4 border ${eventColor(sel)} !text-inherit`} data-event-detail>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex-1">
              <div className="text-xs font-semibold uppercase">{sel.type_tag === 'HOLIDAY' ? 'Holiday' : sel.type_name}{sel.status_code === 'CANCELLED' && ' · cancelled'}</div>
              <h2 className="text-lg font-bold text-slate-900">{sel.title}</h2>
              <div className="text-sm text-slate-700">{whenText(sel)}{sel.location && ` · ${sel.location}`}</div>
              <div className="text-sm text-slate-700">For: <b>{await targetLabels(sel.id)}</b></div>
              {sel.type_tag === 'HOLIDAY' && sel.status_code === 'ACTIVE' && <div className="text-sm text-red-800">No classes – student attendance is not taken on these days.</div>}
              <AdditionalValues enterpriseId={u.enterpriseId} context="CALENDAR_EVENT" attributes={sel.attributes} className="text-sm text-slate-700" />
              {sel.description && <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{sel.description}</p>}
              {manage && <p className="mt-2 text-xs text-slate-500">Added by {sel.created_by} · {sel.notified_count} notification(s) sent{sel.last_notified_at ? `, last ${fmtDateTime(sel.last_notified_at)}` : ''}{sel.reminder_sent_on ? ' · reminder sent' : ''}</p>}
            </div>
            {mayEdit && sel.status_code === 'ACTIVE' && (
              <div className="flex flex-wrap gap-2">
                <Link href={`/calendar/${sel.id}`} className="btn btn-sm">Edit</Link>
                <form action={resendEvent.bind(null, String(sel.id))}><Back to={back} /><ConfirmButton className="btn btn-sm" message="Send the notification again to everyone it is for?">Notify again</ConfirmButton></form>
                <form action={cancelEvent.bind(null, String(sel.id))}><Back to={back} /><input type="hidden" name="notify" value="Y" /><ConfirmButton className="btn btn-sm" message="Cancel this entry? Everyone it is for is told it is cancelled.">Cancel</ConfirmButton></form>
              </div>
            )}
            {mayEdit && <form action={deleteEvent.bind(null, String(sel.id))}><Back to={back} /><ConfirmButton className="btn btn-sm" message="Delete this entry for good? No one is told.">Delete</ConfirmButton></form>}
          </div>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <CalendarMonth month={month} events={grid} base="/calendar" today={today} />
        <Agenda events={inMonth} base="/calendar" month={month} selected={sel ? String(sel.id) : null} />
      </div>
    </div>
  );
}
