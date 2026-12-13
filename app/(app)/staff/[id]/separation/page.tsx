import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { assignmentFor, personDetail } from '@/lib/people';
import { leavingReasons, openSeparation, periodLabel } from '@/lib/separation';
import { itemsWithStaff } from '@/lib/itemRequests';
import { fmtDate, todayISO } from '@/lib/util';
import { AccessGuard } from '@/components/people/AccessGuard';
import { PeriodCalc } from '@/components/people/PeriodCalc';
import { PageHeader, Flash, Back, Select, Empty, type SP } from '@/components/ui';
import { terminateStaff } from '../../separationActions';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';

/** Staff profile › Terminate: notification date, last working date (from the notice period, editable), rehire recommendation, comments. */
export default async function Separation({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_STAFF_ACTION_PRV', 'WRITE');
  const { id } = await params;
  const sp = await searchParams;
  const asOf = await getAsOf();
  const today = todayISO();
  const p = await personDetail(id, today);
  const [ab] = await sql`select * from assignment where person_id = ${id} and assignment_type = 'STAFF'`;
  const a = await assignmentFor(id, 'STAFF', today);
  const open = await openSeparation(id);
  const reasons = await leavingReasons(today);
  const out = await itemsWithStaff(id);
  const back = `/staff/${id}/separation`;
  return (
    <AccessGuard u={u} kind="STAFF" personId={id} asOf={asOf}>
      <div className="max-w-4xl">
        <PageHeader title={`Terminate – ${p?.full_name ?? ''}`} subtitle={<>{ab?.assignment_number} · {a?.job_name ?? 'Staff'} · {a?.bu_name} · hired {fmtDate(ab?.original_start_date)}</>}
          actions={<Link href={`/staff/${id}`} className="btn">Back</Link>} />
        <Flash sp={sp} />
        {!ab || !a || a.system_status_code === 'INACTIVE' ? <Empty>This staff member is not active.</Empty>
          : open ? <div className="card">A {String(open.separation_type).toLowerCase()} is already on record ({open.status_code === 'PENDING' ? 'waiting for approval' : `last working date ${fmtDate(open.last_working_date)}`}). Change or cancel it on the <Link className="link" href={`/staff/${id}`}>staff profile</Link>.</div>
          : (
            <form action={terminateStaff.bind(null, id)} className="card space-y-4" data-separation-form>
              <Back to={back} />
              {out.length > 0 && <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Items are still with this staff member: {out.map((r) => `${r.request_number} (${r.items})`).join('; ')}. Collect them before the last working date.</div>}
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="radio" name="separation_type" value="TERMINATION" defaultChecked /> Termination</label>
                <label className="flex items-center gap-2"><input type="radio" name="separation_type" value="RESIGNATION" /> Resignation (received by the office)</label>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block"><span className="label">Notification Date *</span><input type="date" name="notification_date" defaultValue={today} min={ab.original_start_date} required className="input" /></label>
                <PeriodCalc startName="notification_date" start={today} prefix="nt" value={ab.notice_period ?? ''} unit={ab.notice_unit ?? 'DAYS'} periodLabel="Notice Period" endLabel="Last Working Date" endName="last_working_date" required />
              </div>
              <p className="muted -mt-2">Notice period on the staff record: {periodLabel(ab.notice_period, ab.notice_unit) ?? 'not set'}. The last working date is worked out from it and can be changed. The staff record becomes inactive the day after the last working date.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block"><span className="label">Reason</span><Select name="reason_code" options={reasons} empty="—" /></label>
                <fieldset className="block"><span className="label">Rehire Recommendation *</span>
                  <div className="flex gap-4 pt-2 text-sm">
                    <label className="flex items-center gap-2"><input type="radio" name="rehire_eligible" value="Y" required /> Yes</label>
                    <label className="flex items-center gap-2"><input type="radio" name="rehire_eligible" value="N" /> No</label>
                  </div>
                </fieldset>
              </div>
              <label className="block"><span className="label">Comments</span><textarea name="comments" rows={3} className="input" /></label>
              <div className="grid gap-3 sm:grid-cols-3"><AdditionalFields enterpriseId={u.enterpriseId} context="SEPARATION" dateField="notification_date" /></div>
              <RequiredMarks enterpriseId={u.enterpriseId} page="SEPARATION" />
              <button className="btn btn-primary">Record Termination</button>
            </form>
          )}
      </div>
    </AccessGuard>
  );
}
