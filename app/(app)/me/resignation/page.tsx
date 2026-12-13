import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lk } from '@/lib/lookups';
import { assignmentFor } from '@/lib/people';
import { leavingReasons, periodLabel, separationsOf } from '@/lib/separation';
import { needsApproval } from '@/lib/approvals';
import { addDays, fmtDate, todayISO } from '@/lib/util';
import { PeriodCalc } from '@/components/people/PeriodCalc';
import { PageHeader, Flash, Back, Select, Badge, Empty, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { resign, withdrawResignation } from '../../staff/separationActions';
import { AdditionalFields } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';

const STATUS: Record<string, [string, string]> = {
  PENDING: ['Waiting for approval', 'amber'], APPROVED: ['Accepted', 'green'], REJECTED: ['Rejected', 'red'], WITHDRAWN: ['Withdrawn', 'gray'], CANCELLED: ['Cancelled', 'gray'],
};

/** My Profile › Resignation: submit (with the last working date from the notice period), follow, withdraw. */
export default async function Resignation({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_RESIGNATION_PRV', 'WRITE');
  const sp = await searchParams;
  if (!u.personId) return <div className="card max-w-lg">Your login is not linked to a staff record.</div>;
  const pid = String(u.personId), today = todayISO();
  const [ab] = await sql`select * from assignment where person_id = ${pid} and assignment_type = 'STAFF'`;
  const a = await assignmentFor(pid, 'STAFF', today);
  const list = await separationsOf(pid);
  const open = list.find((s) => s.status_code === 'PENDING' || s.status_code === 'APPROVED');
  const L = await lk();
  const reasons = (await leavingReasons(today)).filter((r) => !['MISCONDUCT', 'POOR_PERFORMANCE', 'PROBATION_NOT_CLEARED', 'END_OF_CONTRACT'].includes(r.value));
  const approval = await needsApproval(u.enterpriseId, 'RESIGNATION', { BUSINESS_UNIT: a?.business_unit_id, BRANCH: a?.branch_id, DEPARTMENT: a?.department_id, JOB: a?.job_id, EMPLOYMENT_TYPE: a?.employment_type_code });
  return (
    <div className="max-w-4xl">
      <PageHeader title="Resignation" subtitle={ab ? `${ab.assignment_number} · ${a?.job_name ?? 'Staff'} · ${a?.bu_name ?? ''}` : undefined} actions={<Link href="/me" className="btn">My Profile</Link>} />
      <Flash sp={sp} />
      {open && (
        <div className={`card mb-4 ${open.status_code === 'PENDING' ? 'border-amber-300 bg-amber-50' : 'border-slate-300'}`} data-my-resignation>
          <h2 className="h2">{open.separation_type === 'RESIGNATION' ? 'Your resignation' : 'Your separation'} <Badge color={STATUS[open.status_code][1]}>{STATUS[open.status_code][0]}</Badge></h2>
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <div><div className="label">Submitted on</div>{fmtDate(open.notification_date)}</div>
            <div><div className="label">Notice period</div>{periodLabel(open.notice_period, open.notice_unit) ?? '—'}</div>
            <div><div className="label">Last working date</div><b>{fmtDate(open.last_working_date)}</b>{open.calculated_lwd && open.calculated_lwd !== open.last_working_date && <div className="text-xs text-slate-500">notice ends {fmtDate(open.calculated_lwd)}</div>}</div>
            <div><div className="label">Reason</div>{L('ACTION_REASON', open.reason_code) || '—'}</div>
          </div>
          {open.comments && <p className="mt-2 text-sm">{open.comments}</p>}
          {open.status_code === 'APPROVED' && <p className="mt-2 text-sm">Your staff record stays active up to {fmtDate(open.last_working_date)} and becomes inactive from {fmtDate(addDays(open.last_working_date, 1))}. Please hand over any items with you before then.</p>}
          {open.status_code === 'PENDING' && (
            <form action={withdrawResignation} className="mt-3"><Back to="/me/resignation" />
              {open.approval_request_id && <Link className="link mr-3 text-sm" href={`/approvals/requests/${open.approval_request_id}`}>Follow the approval</Link>}
              <ConfirmButton className="btn btn-sm" message="Withdraw your resignation?">Withdraw resignation</ConfirmButton></form>)}
        </div>
      )}
      {!ab || !a || a.system_status_code === 'INACTIVE' ? (!open && <Empty>You do not have an active staff record.</Empty>) : !open && (
        <form action={resign} className="card space-y-4" data-resign-form>
          <Back to="/me/resignation" />
          <p className="text-sm">{approval ? 'Your resignation is sent for approval (your manager, then the office). You will be told when it is accepted.' : 'Your resignation is accepted as soon as you submit it.'}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block"><span className="label">Resignation Date</span><input type="date" name="notification_date" value={today} readOnly className="input bg-slate-50" /></label>
            <PeriodCalc startName="notification_date" start={today} prefix="nt" value={ab.notice_period ?? ''} unit={ab.notice_unit ?? 'DAYS'} lockPeriod periodLabel="Notice Period" endLabel="Last Working Date" endName="last_working_date" required endMin={today} />
          </div>
          <p className="muted -mt-2">{ab.notice_period ? `Your notice period is ${periodLabel(ab.notice_period, ab.notice_unit)}. ` : 'No notice period is set on your record. '}The last working date is worked out from it; change it if you are asking for an earlier or later date.</p>
          <label className="block max-w-sm"><span className="label">Reason *</span><Select name="reason_code" options={reasons} value="PERSONAL" required empty="Choose…" /></label>
          <label className="block"><span className="label">Comments</span><textarea name="comments" rows={3} className="input" placeholder="Anything you want the office to know" /></label>
          <div className="grid gap-3 sm:grid-cols-3"><AdditionalFields enterpriseId={u.enterpriseId} context="SEPARATION" dateField="notification_date" /></div>
          <RequiredMarks enterpriseId={u.enterpriseId} page="RESIGNATION" />
          <ConfirmButton className="btn btn-primary" message="Submit your resignation?">Submit Resignation</ConfirmButton>
        </form>
      )}
      {list.filter((s) => s !== open).length > 0 && (
        <div className="card mt-4">
          <h2 className="h2">Earlier</h2>
          <ul className="space-y-1 text-sm">{list.filter((s) => s !== open).map((s) => <li key={s.id}>{s.separation_type === 'RESIGNATION' ? 'Resignation' : 'Termination'} of {fmtDate(s.notification_date)} · last working date {fmtDate(s.last_working_date)} · <Badge color={STATUS[s.status_code][1]}>{STATUS[s.status_code][0]}</Badge></li>)}</ul>
        </div>
      )}
    </div>
  );
}
