import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { targetOptions, isAllAccess, editableEvent, targetValue } from '@/lib/calendar';
import { todayISO } from '@/lib/util';
import { EventFormFields } from '@/components/EventFormFields';
import { PageHeader, Flash, Back, type SP } from '@/components/ui';
import { saveEvent } from '../actions';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';

export default async function EditEvent({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  const { id } = await params;
  const sp = await searchParams;
  const today = todayISO();
  let ev;
  try { ev = await editableEvent(u, id); } catch (e) { return <div className="card">{(e as Error).message}</div>; }
  const chosen = (await sql`select target_type, target_id from calendar_event_target where event_id = ${id}`).map((t) => targetValue(t as any));
  const [types, targets] = [await lookupOptions('CALENDAR_EVENT_TYPE', today), await targetOptions(u, today)];
  // a target no longer offered (e.g. an old class) stays visible
  for (const v of chosen) if (!targets.some((t) => t.value === v)) targets.push({ value: v, label: v });
  return (
    <div className="max-w-5xl">
      <PageHeader title={`Edit – ${ev.title}`} actions={<Link href={`/calendar?m=${String(ev.start_date).slice(0, 7)}&e=${id}`} className="btn">Back</Link>} />
      <Flash sp={sp} />
      <form action={saveEvent} className="card space-y-4" data-event-form>
        <Back to={`/calendar/${id}`} /><input type="hidden" name="_id" value={id} />
        <EventFormFields ev={ev} types={types} targets={targets} chosen={chosen} allAccess={isAllAccess(u)} today={today} extra={<AdditionalFields enterpriseId={u.enterpriseId} context="CALENDAR_EVENT" attributes={ev.attributes} dateField="start_date" />} />
        <RequiredMarks enterpriseId={u.enterpriseId} page="CALENDAR_EVENT" />
        <button className="btn btn-primary">Save</button>
      </form>
    </div>
  );
}
