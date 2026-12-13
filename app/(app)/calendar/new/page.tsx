import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { lookupOptions } from '@/lib/lookups';
import { targetOptions, isAllAccess } from '@/lib/calendar';
import { todayISO } from '@/lib/util';
import { EventFormFields } from '@/components/EventFormFields';
import { PageHeader, Flash, Back, type SP, s } from '@/components/ui';
import { saveEvent } from '../actions';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';

export default async function NewEvent({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_CALENDAR_EVENT_PRV', 'WRITE');
  const sp = await searchParams;
  const today = todayISO();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s(sp.d) ?? '') ? s(sp.d)! : today;
  const [types, targets] = [await lookupOptions('CALENDAR_EVENT_TYPE', today), await targetOptions(u, today)];
  return (
    <div className="max-w-5xl">
      <PageHeader title="New Holiday / Event" actions={<Link href="/calendar" className="btn">Back</Link>} />
      <Flash sp={sp} />
      <form action={saveEvent} className="card space-y-4" data-event-form>
        <Back to="/calendar/new" />
        <EventFormFields types={types} targets={targets} allAccess={isAllAccess(u)} today={d} extra={<AdditionalFields enterpriseId={u.enterpriseId} context="CALENDAR_EVENT" attributes={undefined} dateField="start_date" />} />
        <RequiredMarks enterpriseId={u.enterpriseId} page="CALENDAR_EVENT" />
        <button className="btn btn-primary">Save</button>
      </form>
    </div>
  );
}
