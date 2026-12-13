import { activeMove } from '@/lib/studentToStaff';
import { openSeparation, lastSeparation, separationsOf, periodLabel, leavingReasons } from '@/lib/separation';
import { PeriodCalc } from './PeriodCalc';
import { AdditionalValues } from '../AdditionalFields';
import { saveTerms, editSeparation, rescindSeparation } from '@/app/(app)/staff/separationActions';
import { addDays } from '@/lib/util';
import { loadBackground, yearsBetween, yearsLabel } from '@/lib/background';
import { SchoolRows, ExperienceRows, EducationRows } from './BackgroundFields';
import { SiblingFields } from './SiblingFields';
import { loadSiblings } from '@/lib/siblings';
import { monthEndISO } from '@/lib/util';
import { EVENTS_ENABLED } from '@/lib/features';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { SessionUser } from '@/lib/auth';
import { can } from '@/lib/auth';
import { enterpriseControls, FEES_OFF_NOTE, type StudentArea } from '@/lib/controls';
import { sql } from '@/lib/db';
import { assignmentBase, assignmentFor, personDetail, deletionBlockers, managerOf, type PersonKind } from '@/lib/people';
import { datedRefOptions, nameOn } from '@/lib/dt';
import { lk, lookupOptions } from '@/lib/lookups';
import { fmtDate, fmtDateTime, money, ageOn, todayISO } from '@/lib/util';
import { totals, collectorName } from '@/lib/fees';
import { itemsWithStaff } from '@/lib/itemRequests';
import { PageHeader, Flash, Field, Badge, Back, Tabs, Empty, Select, STATUS_COLOR, here } from '../ui';
import { ConfirmButton } from '../client';
import { PhotoInput } from '../PhotoInput';
import { EditableForm, EditScope } from '../EditMode';
import { deleteIncharge } from '@/app/(app)/staff/actions';
import { rollbackCandidate } from '@/app/(app)/exams/actions';
import { inchargeClasses } from '@/lib/examAccess';
import { PersonFields } from './PersonFields';
import { saveBackgroundTab, saveSiblingsTab, undoHireAsStaff, updatePerson, uploadPhoto, regenerateQr, saveContact, undoAssignment, changeStartDate, deletePerson, saveIdentifier, saveAor } from '@/app/(app)/people/actions';
import { identifiersOf, personEmployerCountry } from '@/lib/identifiers';
import { IdentificationFields } from './IdentificationFields';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-sm">{children || <span className="text-gray-400">—</span>}</div>
    </div>
  );
}

export async function PersonView({ u, kind, personId, asOf, sp }: { u: SessionUser; kind: PersonKind; personId: string; asOf: string; sp: Record<string, any> }) {
  const p = await personDetail(personId, asOf);
  const ab = await assignmentBase(personId, kind);
  if (!p || !ab) notFound();
  const a = await assignmentFor(personId, kind, asOf);
  const mgr = kind === 'STAFF' && a ? await managerOf(personId, asOf) : null;
  const L = await lk();
  const stu = kind === 'STUDENT';
  const ctl = await enterpriseControls(u);
  const move = await activeMove(personId);
  const sep = stu ? null : await openSeparation(personId);
  const [hasStaff] = stu ? await sql`select 1 from assignment where person_id = ${personId} and assignment_type = 'STAFF'` : [];
  const base = stu ? '/students' : '/staff';
  const tab = typeof sp.tab === 'string' ? sp.tab : 'overview';
  const back = here(`${base}/${personId}`, sp);
  const tabs: [string, string][] = stu
    ? [['overview', 'Overview'], ['assignment', 'Assignment History'], ['personal', 'Personal Details'], ['identification', 'Identification'], ['contacts', 'Parents / Contacts'], ['siblings', 'Siblings'], ['school', 'School Details'], ['attendance', 'Attendance'], ['fees', 'Fees'], ['exams', 'Exams'], ...(EVENTS_ENABLED ? [['events', 'Events'] as [string, string]] : []), ['aor', 'Responsibilities']]
    : [['overview', 'Overview'], ['assignment', 'Assignment History'], ['personal', 'Personal Details'], ['identification', 'Identification'], ['contacts', 'Contacts'], ['experience', 'Experience'], ['education', 'Education'], ['attendance', 'Attendance'], ['classes', 'Classes (Incharge)'], ['aor', 'Responsibilities'], ['separation', 'Probation & Exit']];
  const contacts = await sql`select * from person_contact where person_id = ${personId} order by primary_flag desc, id`;
  const ids = await identifiersOf(personId);
  const canEdit = can(u, stu ? 'CD_STUDENT_DIRECTORY_PRV' : 'CD_STAFF_DIRECTORY_PRV', 'WRITE');
  const canAct = can(u, stu ? 'CD_STUDENT_ACTION_PRV' : 'CD_STAFF_ACTION_PRV', 'WRITE');
  const canDelete = can(u, stu ? 'CD_STUDENT_ADMISSION_PRV' : 'CD_STAFF_HIRE_PRV', 'WRITE');
  // Enterprise › Controls: the student sections staff may change (administrators: all)
  const may = (area: StudentArea) => !stu || ctl.studentEdit.includes(area);
  const canPers = canEdit && may('PERSONAL'), canCont = canEdit && may('CONTACTS'), canIds = canEdit && may('IDENTIFICATION'), canPhoto = canEdit && may('PHOTO');
  const canAsg = canAct && may('ASSIGNMENT'), canAorE = canAct && may('AOR');

  return (
    <div className="max-w-7xl">
      <PageHeader
        title={p.full_name}
        subtitle={<>{stu ? 'Student' : 'Staff'} No. <b>{ab.assignment_number}</b> · Person No. {p.person_number} · {a ? <Badge color={STATUS_COLOR[a.system_status_code]}>{a.status_name}</Badge> : <Badge color="gray">No assignment on {fmtDate(asOf)}</Badge>}</>}
        actions={<>
          {canAsg && (a?.system_status_code === 'INACTIVE'
            ? <Link href={`${base}/${personId}/action`} className="btn btn-primary">{stu ? 'Re-admit ▸' : 'Rehire ▸'}</Link>
            : <Link href={`${base}/${personId}/action`} className="btn btn-primary">Actions ▸</Link>)}
          {!stu && canAsg && a && a.system_status_code !== 'INACTIVE' && !sep && <Link href={`/staff/${personId}/separation`} className="btn">Terminate</Link>}
          {stu && !hasStaff && a?.system_status_code !== 'INACTIVE' && can(u, 'CD_STAFF_HIRE_PRV', 'WRITE') && <Link href={`/staff/new?from_student=${personId}`} className="btn">Hire as Staff</Link>}
          {move && can(u, 'CD_STAFF_HIRE_PRV', 'WRITE') && (
            <form action={undoHireAsStaff.bind(null, personId)}><Back to={back} />
              <ConfirmButton className="btn" message={`Undo “Hire as Staff” of ${move.move_date}? The staff record and its staff login are removed and the student record is active again.`}>Undo Hire as Staff</ConfirmButton></form>)}
          {stu && can(u, 'CD_FEE_COLLECT_PRV', 'READ') && (ctl.feesOff ? <span className="btn cursor-not-allowed opacity-50" aria-disabled="true" title={FEES_OFF_NOTE}>Fees</span> : <Link href={`/fees/students/${personId}`} className="btn">Fees</Link>)}
          <Link href={`${base}/${personId}/card`} className="btn">ID Card</Link>
          <Link href={base} className="btn">Back</Link>
        </>}
      />
      <Flash sp={sp} />
      <Tabs tabs={tabs} active={tab} base={`${base}/${personId}`} />

      {sep && (
        <div className={`card mb-4 text-sm ${sep.status_code === 'PENDING' ? 'border-amber-300 bg-amber-50' : 'border-red-200 bg-red-50'}`} data-separation-banner>
          {sep.status_code === 'PENDING'
            ? <>📝 <b>Resignation waiting for approval</b> – submitted {fmtDate(sep.notification_date)}, last working date asked for <b>{fmtDate(sep.last_working_date)}</b>{sep.approval_request_id && <> · <Link className="link" href={`/approvals/requests/${sep.approval_request_id}`}>approval</Link></>}</>
            : <>🚪 <b>{sep.separation_type === 'RESIGNATION' ? 'Resigned' : 'Terminated'}</b> – last working date <b>{fmtDate(sep.last_working_date)}</b>, inactive from {fmtDate(addDays(sep.last_working_date, 1))}{sep.rehire_eligible && <> · rehire recommended: <b>{sep.rehire_eligible === 'Y' ? 'Yes' : 'No'}</b></>}</>}
          {' '}<Link className="link" href={`/staff/${personId}?tab=separation`}>Details</Link>
        </div>
      )}
      {tab === 'overview' && <Overview />}
      {tab === 'separation' && !stu && <SeparationTab />}
      {tab === 'assignment' && <AssignmentHistory />}
      {tab === 'aor' && <Responsibilities />}
      {(tab === 'school' || tab === 'experience' || tab === 'education') && <BackgroundTab part={tab} />}
      {tab === 'personal' && <Personal />}
      {tab === 'identification' && <Identification />}
      {tab === 'contacts' && <Contacts />}
      {tab === 'siblings' && stu && <SiblingsTab />}
      {tab === 'attendance' && <Attendance />}
      {tab === 'fees' && <Fees />}
      {tab === 'exams' && <Exams />}
      {tab === 'events' && EVENTS_ENABLED && <Events />}
      {tab === 'classes' && <Classes />}
    </div>
  );

  async function SeparationTab() {
    const list = await separationsOf(personId);
    const reasons = await leavingReasons(asOf);
    const ST: Record<string, [string, string]> = { PENDING: ['Waiting for approval', 'amber'], APPROVED: ['Accepted', 'green'], REJECTED: ['Rejected', 'red'], WITHDRAWN: ['Withdrawn', 'gray'], CANCELLED: ['Cancelled', 'gray'] };
    const probEnd = ab!.probation_end_date as string | null;
    return (
      <div className="space-y-4">
        <div className="card" data-terms-card>
          <h2 className="h2">Probation &amp; Notice Period</h2>
          <div className="mb-3 grid gap-3 sm:grid-cols-4">
            <Info label="Hire Date">{fmtDate(ab!.original_start_date)}</Info>
            <Info label="Probation">{periodLabel(ab!.probation_period, ab!.probation_unit)}</Info>
            <Info label="Probation End Date">{probEnd ? <>{fmtDate(probEnd)} {probEnd < todayISO() ? <Badge color="green">completed</Badge> : <Badge color="amber">on probation</Badge>}</> : null}</Info>
            <Info label="Notice Period">{periodLabel(ab!.notice_period, ab!.notice_unit)}</Info>
          </div>
          {canAsg && (
            <details><summary className="cursor-pointer text-sm font-medium">Change</summary>
              <form action={saveTerms.bind(null, personId)} className="mt-2 grid items-end gap-3 sm:grid-cols-4">
                <Back to={`/staff/${personId}?tab=separation`} />
                <input type="hidden" name="hire_date" value={ab!.original_start_date} />
                <PeriodCalc startName="hire_date" start={ab!.original_start_date} prefix="pb" value={ab!.probation_period ?? ''} unit={ab!.probation_unit ?? 'MONTHS'} end={probEnd} periodLabel="Probation Period" endLabel="Probation End Date" endName="pb_end" />
                <label className="block"><span className="label">Notice Period</span>
                  <div className="flex gap-2"><input type="number" name="nt_value" min={0} max={3650} defaultValue={ab!.notice_period ?? ''} className="input w-24" aria-label="Notice Period value" />
                    <select name="nt_unit" defaultValue={ab!.notice_unit ?? 'DAYS'} className="input w-28" aria-label="Notice Period unit"><option value="DAYS">Days</option><option value="MONTHS">Months</option></select></div></label>
                <button className="btn btn-primary">Save</button>
              </form>
            </details>
          )}
        </div>
        <div className="card" data-separations>
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Resignation / Termination</h2>
            {canAsg && a && a.system_status_code !== 'INACTIVE' && !sep && <Link href={`/staff/${personId}/separation`} className="btn btn-sm">Terminate</Link>}</div>
          {!list.length && <Empty>No resignation or termination on record.</Empty>}
          <div className="space-y-3">{list.map((s) => {
            const live = s.status_code === 'PENDING' || s.status_code === 'APPROVED';
            return (
              <div key={s.id} className="rounded-md border border-slate-200 p-3" data-separation={s.status_code}>
                <div className="mb-2 flex flex-wrap items-center gap-2 font-medium">{s.separation_type === 'RESIGNATION' ? 'Resignation' : 'Termination'} <Badge color={ST[s.status_code][1]}>{ST[s.status_code][0]}</Badge>
                  {s.approval_request_id && <Link className="link text-xs" href={`/approvals/requests/${s.approval_request_id}`}>approval</Link>}</div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Info label="Notification Date">{fmtDate(s.notification_date)}</Info>
                  <Info label="Notice Period">{periodLabel(s.notice_period, s.notice_unit)}</Info>
                  <Info label="Last Working Date"><b>{fmtDate(s.last_working_date)}</b>{s.calculated_lwd && s.calculated_lwd !== s.last_working_date && <span className="block text-xs text-slate-500">calculated {fmtDate(s.calculated_lwd)}</span>}</Info>
                  <Info label="Inactive From">{s.action_date ? fmtDate(s.action_date) : null}</Info>
                  <Info label="Reason">{L('ACTION_REASON', s.reason_code)}</Info>
                  <Info label="Rehire Recommendation">{s.rehire_eligible ? (s.rehire_eligible === 'Y' ? 'Yes' : <span className="font-semibold text-red-700">No</span>) : null}</Info>
                  <Info label="Recorded By">{s.created_by} · {fmtDateTime(s.creation_date)}</Info>
                  <Info label="Comments">{s.comments}</Info>
                </div>
                <AdditionalValues enterpriseId={u.enterpriseId} context="SEPARATION" attributes={s.attributes} className="mt-2 text-sm" />
                {live && canAsg && (
                  <details className="mt-2"><summary className="cursor-pointer text-sm font-medium">Change / cancel</summary>
                    <form action={editSeparation.bind(null, String(s.id))} className="mt-2 grid items-end gap-3 sm:grid-cols-4">
                      <Back to={`/staff/${personId}?tab=separation`} />
                      <label className="block"><span className="label">Last Working Date</span><input type="date" name="last_working_date" defaultValue={s.last_working_date} min={s.notification_date} className="input" /></label>
                      <label className="block"><span className="label">Reason</span><Select name="reason_code" options={reasons} value={s.reason_code} empty="—" /></label>
                      <fieldset><span className="label">Rehire Recommendation</span><div className="flex gap-3 pt-2 text-sm">
                        <label className="flex items-center gap-1"><input type="radio" name="rehire_eligible" value="Y" defaultChecked={s.rehire_eligible === 'Y'} /> Yes</label>
                        <label className="flex items-center gap-1"><input type="radio" name="rehire_eligible" value="N" defaultChecked={s.rehire_eligible === 'N'} /> No</label></div></fieldset>
                      <label className="block sm:col-span-4"><span className="label">Comments</span><textarea name="comments" rows={2} defaultValue={s.comments ?? ''} className="input" /></label>
                      <button className="btn btn-primary">Save</button>
                    </form>
                    <form action={rescindSeparation.bind(null, String(s.id))} className="mt-2"><Back to={`/staff/${personId}?tab=separation`} />
                      <ConfirmButton className="btn btn-sm" message={s.status_code === 'PENDING' ? 'Withdraw this pending resignation?' : 'Cancel this separation? The termination is removed and the staff record is active again.'}>{s.status_code === 'PENDING' ? 'Withdraw resignation' : `Cancel ${s.separation_type === 'RESIGNATION' ? 'resignation' : 'termination'}`}</ConfirmButton></form>
                  </details>
                )}
              </div>);
          })}</div>
        </div>
      </div>
    );
  }

  async function Overview() {
    let feeBox = null;
    if (stu) {
      const d = await sql`select * from fee_demand_v where person_id = ${personId}`;
      const t = totals(d);
      const overdue = d.filter((r) => r.cancelled_flag === 'N' && Number(r.balance_amount) > 0 && r.due_date <= monthEndISO(asOf)).reduce((s, r) => s + Number(r.balance_amount), 0);
      feeBox = (
        <div className="card">
          <h2 className="h2">Fees</h2>
          {a && (
            <div className="mb-3 grid grid-cols-2 gap-3 border-b border-black/10 pb-3">
              <Info label="Fee Frequency">{L('FEE_FREQUENCY', a.fee_frequency_code)}</Info>
              <Info label="Fee Type">{L('FEE_TYPE', a.fee_type_code ?? 'TUITION')}</Info>
              <Info label="Fee Amount">{a.fee_amount !== null && a.fee_amount !== undefined
                ? <>{money(a.fee_amount)} per installment<span className="block text-xs text-slate-500">from the assignment</span></>
                : <>—<span className="block text-xs text-slate-500">from Fee Structures</span></>}</Info>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Info label="Total Due">{money(t.due)}</Info><Info label="Paid">{money(t.paid)}</Info>
            <Info label="Exception">{money(t.exempted)}</Info><Info label="Pending (incl. upcoming)">{money(t.balance)}</Info>
            <Info label="Overdue (till this month)"><span className={overdue > 0 ? 'font-bold text-red-700' : ''}>{money(overdue)}</span></Info>
          </div>
          {ctl.feesOff ? <span className="btn btn-sm mt-3 cursor-not-allowed opacity-50" aria-disabled="true" title={FEES_OFF_NOTE}>Open fee page</span> : <Link href={`/fees/students/${personId}`} className="btn btn-sm mt-3">Open fee page</Link>}
        </div>
      );
    }
    const out = stu ? [] : await itemsWithStaff(personId);
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {out.length > 0 && (
          <div className="card border-purple-300 bg-purple-50 lg:col-span-3" data-items-with-staff>
            <h2 className="h2">Items with {p.first_name} (Item Pass)</h2>
            <ul className="space-y-1 text-sm">{out.map((r) => {
              const late = r.to_date < todayISO();
              return <li key={r.id}><Link className="link font-medium" href={`/item-requests/${r.id}`}>{r.request_number}</Link> · {r.items} · due back <b className={late ? 'text-red-700' : ''}>{fmtDate(r.to_date)}</b>{late && <Badge color="red">overdue</Badge>}</li>;
            })}</ul>
          </div>
        )}
        <div className="card space-y-3">
          <div className="flex gap-4">
            {p.has_photo ? <img src={`/api/photo/${personId}`} alt="" className="h-28 w-24 rounded object-cover" /> : <div className="flex h-28 w-24 items-center justify-center rounded bg-black/10 text-3xl font-bold">{p.first_name?.[0]}</div>}
            <img src={`/api/qr/${personId}`} alt="QR" className="h-28 w-28" />
          </div>
          {canPhoto && (
            <form action={uploadPhoto.bind(null, kind, personId)} className="flex gap-2">
              <Back to={back} /><PhotoInput required /><button className="btn btn-sm">Upload</button>
            </form>
          )}
          {canPhoto && (
            <form action={regenerateQr.bind(null, kind, personId)}><Back to={back} />
              <ConfirmButton className="btn btn-sm" message="Issue a new QR code? Printed ID cards will stop working.">Re-issue QR code</ConfirmButton></form>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Info label="Date of Birth">{fmtDate(p.date_of_birth)}{p.date_of_birth && ` (${ageOn(p.date_of_birth, asOf)} yrs)`}</Info>
            <Info label="Gender">{L('GENDER', p.gender_code)}</Info>
            <Info label="Blood Group">{L('BLOOD_GROUP', p.blood_group_code)}</Info>
            {stu && <Info label="Weight / Height">{p.weight_kg != null ? `${Number(p.weight_kg)} kg` : '—'} · {p.height_cm != null ? `${Number(p.height_cm)} cm` : '—'}</Info>}
            <Info label="Identification">{ids.length ? `${L('IDENTIFICATION_TYPE', ids[0].id_type_code)} ${ids[0].id_number}` : <Link className="text-red-700 underline" href={`${base}/${personId}?tab=identification`}>Missing – add now</Link>}</Info>
            <Info label="Mobile">{p.phone}</Info>
            <Info label="Email">{p.email}</Info>
            <Info label="City">{p.city}</Info>
            <Info label="Emergency">{p.emergency_contact_name} {p.emergency_contact_phone}</Info>
            <Info label="Medical">{p.medical_notes}</Info>
          </div>
        </div>
        <div className="card">
          <h2 className="h2">Assignment as of {fmtDate(asOf)}</h2>
          {!a ? <Empty>No assignment effective on this date.</Empty> : (
            <div className="grid grid-cols-2 gap-3">
              <Info label={stu ? 'Admission Date' : 'Hire Date'}>{fmtDate(ab!.original_start_date)}</Info>
              <Info label="Last Action">{a.action_name} ({fmtDate(a.effective_start_date)})</Info>
              <Info label="Legal Employer">{a.le_name}</Info>
              <Info label="Business Unit">{a.bu_name}</Info>
              <Info label="Branch">{a.branch_name}</Info>
              {stu ? <>
                <Info label="Class › Section">{a.class_name}{a.section_name && ` › ${a.section_name}`}</Info>
                <Info label="Grade">{a.grade_name}</Info>
                <Info label="Competition Category">{L('COMPETITION_CATEGORY', a.competition_category_code)}</Info>
                <Info label="Academic Year">{a.academic_year_name}</Info>
                <Info label="House">{a.house_name}</Info>
                <Info label="Club">{a.club_name}</Info>
                <Info label="Community">{a.community_name}</Info>
              </> : <>
                <Info label="Job">{a.job_name}</Info>
                <Info label="Position">{a.position_name}</Info>
                <Info label="Manager">{mgr ? <>{mgr.full_name} ({mgr.assignment_number}){mgr.source === 'POSITION' && <span className="block text-xs text-slate-500">from position hierarchy{mgr.position_name ? ` – ${mgr.position_name}` : ''}</span>}</> : '—'}</Info>
                <Info label="Department">{a.department_name}</Info>
                <Info label="Grade">{a.staff_grade_name}</Info>
                <Info label="Employment Type">{L('EMPLOYMENT_TYPE', a.employment_type_code)}</Info>
                <Info label="Category">{L('EMPLOYMENT_CATEGORY', a.employment_category_code)}</Info>
                <Info label="Payroll Status">{L('PAYROLL_STATUS', a.payroll_status_code)}</Info>
              </>}
              <Info label="Person Type">{a.person_type_name}</Info>
            </div>
          )}
          {a && <AdditionalValues enterpriseId={u.enterpriseId} context={`${kind}_ASSIGNMENT`} attributes={a.attributes} className="mt-3 text-sm" />}
        </div>
        <div className="space-y-4">
          {feeBox}
          {canDelete && <DeleteCard />}
          {canAsg && (
            <form action={changeStartDate.bind(null, kind, personId)} className="card space-y-2">
              <Back to={back} />
              <h2 className="h2">Change {stu ? 'Admission' : 'Hire'} Date</h2>
              <p className="muted">Currently <b>{fmtDate(ab!.original_start_date)}</b>. The first assignment version moves with it; the date must suit the class/branch and any attendance or payments.</p>
              <div className="flex gap-2"><input type="date" name="new_date" defaultValue={ab!.original_start_date} required className="input" />
                <ConfirmButton className="btn" message={`Change the ${stu ? 'admission' : 'hire'} date?`}>Change</ConfirmButton></div>
            </form>
          )}
          <div className="card">
            <h2 className="h2">{stu ? 'Parents / Guardian' : 'Contacts'}</h2>
            {contacts.length ? contacts.map((c) => (
              <div key={c.id} className="mb-2 text-sm"><b>{L('RELATIONSHIP', c.relationship_code)}</b>: {c.name} {c.phone && `· ${c.phone}`} {c.primary_flag === 'Y' && <Badge color="blue">Primary</Badge>}</div>
            )) : <Empty>No contacts</Empty>}
          </div>
        </div>
      </div>
    );
  }

  async function DeleteCard() {
    const blockers = await deletionBlockers(personId, kind);
    return (
      <form action={deletePerson.bind(null, kind, personId)} className="card">
        <Back to={back} />
        <h2 className="h2">Delete {stu ? 'Student' : 'Staff'}</h2>
        {blockers.length ? (
          <p className="text-sm text-gray-600">Cannot be deleted: {blockers.join(', ')}. {stu ? <>Delete those receipts on the <a className="link" href={`/fees/students/${personId}`}>fee page</a> first, or use a Withdrawal action.</> : 'Use a Termination action instead.'}</p>
        ) : (
          <>
            <p className="muted mb-2">{stu
              ? 'For records entered by mistake. Removes the student with their assignment history, attendance, fee lines and exceptions, exam and event entries and the student’s own login (parent logins that see only this child are switched off). Not possible once a payment is recorded.'
              : 'For records entered by mistake. Removes the hire, the personal record and their own login.'}</p>
            <ConfirmButton className="btn btn-danger" message={stu ? `Delete student ${p.full_name} (${ab!.assignment_number}) with all their attendance, fee lines, exam and event entries? This cannot be undone.` : `Delete staff ${p.full_name} (${ab!.assignment_number})? This cannot be undone.`}>Delete</ConfirmButton>
          </>
        )}
      </form>
    );
  }

  async function Responsibilities() {
    const typeCode = stu ? 'STUDENT_AOR' : 'STAFF_AOR';
    const rows = await sql`select r.*, y.name ay_name from area_of_responsibility r left join academic_year y on y.id = r.academic_year_id
      where r.person_id = ${personId} and r.person_category = ${kind} order by r.start_date desc, r.id desc`;
    const types = await lookupOptions(typeCode, asOf);
    const years = stu ? (await sql`select id, name from academic_year where enterprise_id = ${u.enterpriseId} order by start_date desc`).map((y) => ({ value: String(y.id), label: y.name })) : [];
    const [cur] = stu ? await sql`select id from academic_year where enterprise_id = ${u.enterpriseId} and ${asOf}::date between start_date and end_date` : [];
    const formFields = (r?: any) => (
      <>
        <Field label="Responsibility *"><Select name="aor_type_code" options={types} value={r?.aor_type_code} required /></Field>
        {stu && <Field label="Academic Year *"><Select name="academic_year_id" options={years} value={r ? String(r.academic_year_id) : cur?.id ? String(cur.id) : null} required /></Field>}
        <Field label="From" help={stu ? 'Empty = year start (or admission)' : 'Empty = today'}><input type="date" name="start_date" defaultValue={r?.start_date ?? ''} className="input" /></Field>
        <Field label="To" help={stu ? 'Empty = end of the year' : 'Empty = open-ended'}><input type="date" name="end_date" defaultValue={r && r.end_date !== '4712-12-31' ? r.end_date : ''} className="input" /></Field>
        <Field label="Remarks"><input name="remarks" defaultValue={r?.remarks ?? ''} className="input" /></Field>
      </>
    );
    return (
      <div className="space-y-4">
        <div className="card overflow-x-auto">
          <h2 className="h2">Areas of Responsibility</h2>
          <table className="tbl">
            <thead><tr><th>Responsibility</th>{stu && <th>Academic Year</th>}<th>From</th><th>To</th><th>Remarks</th><th>Status</th>{canAorE && <th></th>}</tr></thead>
            <tbody>{rows.map((r) => {
              const active = asOf >= r.start_date && asOf <= r.end_date;
              return (
                <tr key={r.id}>
                  <td>{L(typeCode, r.aor_type_code)}</td>{stu && <td>{r.ay_name}</td>}
                  <td className="whitespace-nowrap">{fmtDate(r.start_date)}</td><td className="whitespace-nowrap">{r.end_date === '4712-12-31' ? '—' : fmtDate(r.end_date)}</td>
                  <td>{r.remarks}</td><td>{active ? <Badge color="green">Active</Badge> : r.start_date > asOf ? <Badge color="blue">Future</Badge> : <Badge>Ended</Badge>}</td>
                  {canAorE && <td className="whitespace-nowrap">
                    <details><summary className="btn btn-sm">Edit</summary>
                      <form action={saveAor.bind(null, kind, personId, String(r.id))} className="mt-2 grid w-[44rem] max-w-[90vw] gap-2 rounded-md border bg-white p-3 sm:grid-cols-2">
                        <Back to={`${base}/${personId}?tab=aor`} />{formFields(r)}
                        <div className="flex gap-2 sm:col-span-2"><button className="btn btn-primary btn-sm">Save</button>
                          <ConfirmButton className="btn btn-sm btn-danger" name="_delete" value="1" message={`Delete the responsibility ${L(typeCode, r.aor_type_code)}?`}>Delete</ConfirmButton></div>
                      </form>
                    </details>
                  </td>}
                </tr>
              );
            })}</tbody>
          </table>
          {!rows.length && <Empty>No responsibilities recorded.</Empty>}
        </div>
        {canAorE && (
          <form action={saveAor.bind(null, kind, personId, null)} className="card">
            <Back to={`${base}/${personId}?tab=aor`} />
            <h2 className="h2">Add Responsibility</h2>
            <div className={`grid gap-3 ${stu ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>{formFields()}</div>
            <button className="btn btn-primary mt-3">Add</button>
            <p className="muted mt-2">{stu ? 'Student responsibilities belong to an academic year; the dates must be inside it.' : 'Staff responsibilities are date based.'} New responsibility types can be added under Configuration › Lookups › {stu ? 'Student' : 'Staff'} Area of Responsibility.</p>
          </form>
        )}
      </div>
    );
  }

  async function AssignmentHistory() {
    const rows = await sql`select * from assignment_f where id = ${ab!.id} order by effective_start_date desc`;
    const mids = [...new Set(rows.map((r) => r.manager_person_id).filter(Boolean).map(String))];
    const mgrNames: Record<string, string> = Object.fromEntries((mids.length ? await sql`select a.person_id, a.assignment_number,
        (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) n
      from assignment a where a.person_id in ${sql(mids)} and a.assignment_type = 'STAFF'` : []).map((m) => [String(m.person_id), `${m.n} (${m.assignment_number})`]));
    const E = u.enterpriseId;
    const V = async (k: string) => datedRefOptions(k, E);
    const o = {
      action: await V(stu ? 'student-actions' : 'staff-actions'), status: await V(stu ? 'student-statuses' : 'staff-statuses'),
      bu: await V('business-units'), br: await V('branches'), cls: await V('classes'), sec: await V('sections'), grade: await V('student-grades'),
      job: await V('jobs'), dept: await V('departments'), sgrade: await V('staff-grades'), pos: await V('positions'),
    };
    // names as they were on each row's start date
    const at = (k: keyof typeof o, id: any, d: string) => (id ? nameOn(o[k], id, d).split(' › ').at(-1) : '');
    return (
      <div className="card overflow-x-auto">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="h2 mb-0">Assignment History (date-effective)</h2>
          {canAsg && rows.length > 1 && (
            <form action={undoAssignment.bind(null, kind, personId)}><Back to={back} /><ConfirmButton className="btn btn-sm" message="Remove the latest assignment change?">Undo latest change</ConfirmButton></form>
          )}
        </div>
        <table className="tbl">
          <thead><tr><th>From</th><th>To</th><th>Action</th><th>Reason</th><th>Status</th><th>Business Unit</th><th>Branch</th>
            {stu ? <><th>Class › Section</th><th>Grade</th><th>Fee Freq.</th><th>Fee</th></> : <><th>Job</th><th>Position</th><th>Manager</th><th>Department</th><th>Grade</th><th>Payroll</th></>}
            <th>Comments</th><th>By</th></tr></thead>
          <tbody>{rows.map((r) => {
            const d = r.effective_start_date;
            return (
            <tr key={d} className={asOf >= r.effective_start_date && asOf <= r.effective_end_date ? 'bg-amber-50' : ''}>
              <td className="whitespace-nowrap">{fmtDate(r.effective_start_date)}</td><td className="whitespace-nowrap">{fmtDate(r.effective_end_date)}</td>
              <td>{at('action', r.action_id, d)}</td><td>{L('ACTION_REASON', r.action_reason_code)}</td><td>{at('status', r.assignment_status_id, d)}</td><td>{at('bu', r.business_unit_id, d)}</td><td>{at('br', r.branch_id, d)}</td>
              {stu ? <><td>{at('cls', r.class_id, d)}{r.section_id && ` › ${at('sec', r.section_id, d)}`}</td><td>{at('grade', r.student_grade_id, d)}</td><td>{L('FEE_FREQUENCY', r.fee_frequency_code)}</td><td className="text-right">{r.fee_amount !== null ? money(r.fee_amount) : <span className="text-xs text-slate-400">structure</span>}</td></>
                : <><td>{at('job', r.job_id, d)}</td><td>{at('pos', r.position_id, d)}</td><td>{r.manager_person_id ? (mgrNames[String(r.manager_person_id)] ?? '') : <span className="text-xs text-slate-400">position</span>}</td><td>{at('dept', r.department_id, d)}</td><td>{at('sgrade', r.staff_grade_id, d)}</td><td>{L('PAYROLL_STATUS', r.payroll_status_code)}</td></>}
              <td>{r.comments}</td><td className="text-xs text-gray-500">{r.last_updated_by}<br />{fmtDateTime(r.last_update_date)}</td>
            </tr>);
          })}
          </tbody>
        </table>
      </div>
    );
  }

  async function Personal() {
    const hist = await sql`select * from person_f where id = ${personId} order by effective_start_date desc`;
    return (
      <div className="space-y-4">
        {(
          <EditableForm action={updatePerson.bind(null, kind, personId)} canEdit={canPers}>
            <Back to={back} />
            <div className="mb-3 flex flex-wrap items-end gap-3 rounded-md bg-black/[0.03] p-3">
              <Field label="Change Mode"><select name="mode" className="input"><option value="UPDATE">Update – new version from date</option><option value="CORRECT">Correct – fix current version</option></select></Field>
              <Field label="Effective Date"><input type="date" name="effective_date" defaultValue={asOf} required className="input" /></Field>
              <span className="muted pb-2">Current version: {fmtDate(p.effective_start_date)} → {fmtDate(p.effective_end_date)}</span>
            </div>
            <div className="grid-form"><PersonFields p={p} asOf={asOf} enterpriseId={u.enterpriseId} kind={kind} dateField="effective_date" /></div>
          </EditableForm>
        )}
        <div className="card overflow-x-auto">
          <h2 className="h2">History</h2>
          <table className="tbl"><thead><tr><th>From</th><th>To</th><th>Name</th><th>Mobile</th><th>Email</th><th>Address</th><th>Marital Status</th><th>By</th></tr></thead>
            <tbody>{hist.map((h) => (
              <tr key={h.effective_start_date}><td>{fmtDate(h.effective_start_date)}</td><td>{fmtDate(h.effective_end_date)}</td>
                <td>{[h.first_name, h.middle_name, h.last_name].filter(Boolean).join(' ')}</td><td>{h.phone}</td><td>{h.email}</td>
                <td>{[h.address_line1, h.city, L('STATE', h.state_code)].filter(Boolean).join(', ')}</td><td>{L('MARITAL_STATUS', h.marital_status_code)}</td>
                <td className="text-xs text-gray-500">{h.last_updated_by}</td></tr>))}
            </tbody></table>
        </div>
      </div>
    );
  }

  async function Identification() {
    const empCountry = await personEmployerCountry(sql, personId, asOf, kind);
    const row = (r: any) => (
      <form key={r?.id ?? 'new'} action={saveIdentifier.bind(null, kind, personId, r?.id ?? null)} className={`rounded-md border p-3 ${r ? 'border-black/10' : 'border-green-300 bg-green-50'}`}>
        <Back to={back} />
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5"><IdentificationFields prefix="idf" asOf={asOf} value={r ?? {}} required employerCountry={empCountry} /></div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="idf_primary" value="Y" defaultChecked={r?.primary_flag === 'Y'} /> Primary document</label>
          <button className="btn btn-sm">{r ? 'Save' : 'Add document'}</button>
          {r && ids.length > 1 && <ConfirmButton className="btn btn-sm" name="_delete" value="1" message="Remove this document?">Remove</ConfirmButton>}
        </div>
      </form>
    );
    return (
      <div className="card">
        {!ids.length && <div className="mb-3 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800">No identification recorded – it is mandatory. Add a document below.</div>}
        <EditScope canEdit={canIds}>
          <div className="space-y-3">{ids.map(row)}{canIds && row(null)}</div>
        </EditScope>
        <p className="muted mt-3">Each document number can belong to only one person (students and staff). Spaces and hyphens are ignored when comparing.</p>
      </div>
    );
  }

  async function Contacts() {
    const rels = await lookupOptions('RELATIONSHIP', asOf);
    const row = (c: any) => (
      <form key={c?.id ?? 'new'} action={saveContact.bind(null, kind, personId, c?.id ?? null)} className={`grid items-end gap-2 sm:grid-cols-7 ${c ? '' : 'rounded bg-green-50 p-2'}`}>
        <Back to={back} />
        <Select name="relationship_code" options={rels} value={c?.relationship_code} required />
        <input name="name" defaultValue={c?.name} placeholder="Name" className="input" required />
        <input name="phone" defaultValue={c?.phone ?? ''} placeholder="Phone" className="input" />
        <input name="email" defaultValue={c?.email ?? ''} placeholder="Email" className="input" />
        <input name="occupation" defaultValue={c?.occupation ?? ''} placeholder="Occupation" className="input" />
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="primary_flag" value="Y" defaultChecked={c?.primary_flag === 'Y'} /> Primary</label>
        {canCont && <div className="flex gap-1"><button className="btn btn-sm">{c ? 'Save' : 'Add'}</button>{c && <button name="_delete" value="1" className="btn btn-sm">✕</button>}</div>}
      </form>
    );
    return <div className="card"><EditScope canEdit={canCont}><div className="space-y-2">{contacts.map(row)}{canCont && row(null)}</div></EditScope></div>;
  }

  async function Attendance() {
    const table = stu ? 'student_attendance' : 'staff_attendance';
    const months = await sql`
      select to_char(attendance_date, 'YYYY-MM') m,
        count(*) filter (where lv.tag = 'PRESENT')::int present, count(*) filter (where lv.tag = 'HALF')::int half,
        count(*) filter (where lv.tag = 'ABSENT')::int absent, count(*) filter (where lv.tag is distinct from 'EXCLUDE')::int total
      from ${sql(table)} t left join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = t.status_code
      where person_id = ${personId} group by 1 order by 1 desc limit 12`;
    const recent = await sql`select * from ${sql(table)} where person_id = ${personId} order by attendance_date desc limit 30`;
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card"><h2 className="h2">Monthly Summary</h2>
          <table className="tbl"><thead><tr><th>Month</th><th>Present</th><th>Half Day</th><th>Absent</th><th>%</th></tr></thead>
            <tbody>{months.map((m) => <tr key={m.m}><td>{m.m}</td><td>{m.present}</td><td>{m.half}</td><td>{m.absent}</td><td>{m.total ? Math.round(((m.present + m.half / 2) / m.total) * 100) : 0}%</td></tr>)}</tbody></table>
          {!months.length && <Empty />}
        </div>
        <div className="card"><h2 className="h2">Recent</h2>
          <table className="tbl"><thead><tr><th>Date</th><th>Status</th><th>Source</th><th>Time</th><th>By</th></tr></thead>
            <tbody>{recent.map((r) => <tr key={r.id}><td>{fmtDate(r.attendance_date)}</td><td><Badge color={STATUS_COLOR[r.status_code]}>{L('ATTENDANCE_STATUS', r.status_code)}</Badge></td><td>{L('ATTENDANCE_SOURCE', r.source_code)}</td><td className="text-xs">{fmtDateTime(r.check_in_time)}{r.check_out_time && ` → ${fmtDateTime(r.check_out_time)}`}</td><td className="text-xs">{r.marked_by}</td></tr>)}</tbody></table>
          {!recent.length && <Empty />}
        </div>
      </div>
    );
  }

  async function Fees() {
    const rows = await sql`select d.*, y.name ay_name from fee_demand_v d left join academic_year y on y.id = d.academic_year_id where person_id = ${personId} and cancelled_flag = 'N' order by due_date`;
    const t = totals(rows);
    const receipts = await sql`select fp.*, ${collectorName} collector_name from fee_payment fp where fp.person_id = ${personId} order by fp.payment_date desc, fp.id desc`;
    return (
      <div className="card overflow-x-auto">
        <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
          <span>Due <b>{money(t.due)}</b></span><span>Paid <b>{money(t.paid)}</b></span><span>Exception <b>{money(t.exempted)}</b></span><span>Pending <b className="text-red-700">{money(t.balance)}</b></span>
          {ctl.feesOff ? <span className="btn btn-primary btn-sm ml-auto cursor-not-allowed opacity-50" aria-disabled="true" title={FEES_OFF_NOTE}>Collect / manage fees</span> : <Link href={`/fees/students/${personId}`} className="btn btn-primary btn-sm ml-auto">Collect / manage fees</Link>}
        </div>
        <table className="tbl"><thead><tr><th>Due</th><th>Fee</th><th>Period</th><th>Amount</th><th>Paid</th><th>Exception</th><th>Balance</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{fmtDate(r.due_date)}</td><td>{r.description}</td><td>{r.period_label}</td><td>{money(r.amount)}</td><td>{money(r.paid_amount)}</td><td>{money(r.exempted_amount)}</td><td>{money(r.balance_amount)}</td><td><Badge color={STATUS_COLOR[r.payment_status]}>{L('FEE_PAYMENT_STATUS', r.payment_status)}</Badge></td></tr>)}</tbody></table>
        {!rows.length && <Empty />}
        <h3 className="mb-1 mt-5 text-sm font-semibold">Receipts</h3>
        <table className="tbl"><thead><tr><th>Receipt No.</th><th>Date</th><th>Mode</th><th className="text-right">Amount</th><th>Collected by</th><th></th></tr></thead>
          <tbody>{receipts.map((r) => <tr key={r.id} className={r.status_code === 'CANCELLED' ? 'opacity-60' : ''}>
            <td className="font-medium">{r.receipt_number}{r.status_code === 'CANCELLED' && <> <Badge color="red">Cancelled</Badge></>}</td><td>{fmtDate(r.payment_date)}</td>
            <td>{L('PAYMENT_MODE', r.payment_mode_code)}</td><td className="text-right">{money(r.amount)}</td><td className="text-xs">{r.collector_name}</td>
            <td><Link className="btn btn-sm" href={`/fees/receipt/${r.id}`}>View / Print</Link></td></tr>)}</tbody></table>
        {!receipts.length && <Empty>No receipts yet.</Empty>}
      </div>
    );
  }

  /** School details (students), work experience and education (staff). */
  async function SiblingsTab() {
    const rows = await loadSiblings(personId, asOf);
    const genders = await lookupOptions('GENDER', asOf);
    const plain = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v === null ? null : typeof v === 'object' ? String(v) : v]));
    return (
      <div className="space-y-4">
        <div className="card" data-siblings-view>
          <h2 className="h2">Siblings</h2>
          {rows.length ? (
            <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Name</th><th>Gender</th><th>Date of Birth</th><th>Age</th><th>School</th><th>Standard / Class</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.id}>
                <td>{r.sibling_person_id ? <Link className="link font-medium" href={`/students/${r.sibling_person_id}`}>{r.name}</Link> : r.name}{r.assignment_number && <div className="text-xs text-slate-500">{r.assignment_number}</div>}</td>
                <td>{L('GENDER', r.gender_code)}</td><td>{fmtDate(r.date_of_birth)}</td><td>{r.date_of_birth ? ageOn(r.date_of_birth, asOf) : ''}</td>
                <td>{r.sibling_person_id ? <>Studying with us{r.status_code === 'INACTIVE' && <Badge color="gray">left</Badge>}</> : r.school_name}</td>
                <td>{r.sibling_person_id ? r.class_name : r.standard}</td></tr>)}</tbody></table></div>
          ) : <Empty>No siblings recorded.</Empty>}
        </div>
        {canCont && (
          <details className="card"><summary className="cursor-pointer font-medium">Change siblings</summary>
            <form action={saveSiblingsTab.bind(null, personId)} className="mt-3 space-y-3">
              <Back to={`${back.split('?')[0]}?tab=siblings`} />
              <SiblingFields rows={rows.map(plain)} genders={genders} />
              <button className="btn btn-primary">Save</button>
            </form>
          </details>
        )}
      </div>
    );
  }

  async function BackgroundTab({ part }: { part: 'school' | 'experience' | 'education' }) {
    const bg = await loadBackground(personId);
    const docs = bg.docs.map((d) => ({ id: String(d.id), ref_table: d.ref_table as string, ref_id: String(d.ref_id), doc_kind: d.doc_kind as string, file_name: d.file_name as string | null }));
    const [mediums, boards, levels] = await Promise.all(['SCHOOL_MEDIUM', 'EDUCATION_BOARD', 'EDUCATION_LEVEL'].map((t) => lookupOptions(t, asOf)));
    const may = part === 'school' ? canPers : canEdit;
    const plain = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v === null ? null : typeof v === 'object' ? String(v) : v]));
    const totalYears = bg.experience.reduce((t, r) => t + yearsBetween(r.from_date, r.to_date), 0);
    return (
      <form action={saveBackgroundTab.bind(null, kind, personId, part)} className="card space-y-3">
        <Back to={`${back.split('?')[0]}?tab=${part}`} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="h2 mb-0">{part === 'school' ? 'School Details' : part === 'experience' ? 'Previous Work Experience' : 'Education'}</h2>
          {part === 'experience' && <span className="text-sm">Total experience: <b>{yearsLabel(totalYears)}</b></span>}
        </div>
        <EditScope canEdit={may}>
          {part === 'school' && <SchoolRows rows={bg.schools.map(plain)} mediums={mediums} boards={boards} docs={docs} />}
          {part === 'experience' && <ExperienceRows rows={bg.experience.map(plain)} docs={docs} />}
          {part === 'education' && <EducationRows rows={bg.education.map(plain)} levels={levels} docs={docs} />}
        </EditScope>
        {may && <button className="btn btn-primary">Save</button>}
      </form>
    );
  }

  async function Exams() {
    const rows = await sql`select c.*, e.name, e.exam_date, e.exam_type_code, e.outcome_code, e.exam_scope, e.class_id exam_class_id, y.name ay_name,
        (select coalesce(sum(es.max_marks), 0) from exam_subject es where es.exam_id = c.exam_id and (es.grade_id = c.current_grade_id or es.grade_id is null)
          and (es.optional_flag = 'N' or exists (select 1 from exam_candidate_subject x where x.candidate_id = c.id and x.exam_subject_id = es.id))) max_total,
        (select name from student_grade_f g where g.id = c.promoted_to_grade_id order by effective_start_date desc limit 1) promoted_to
      from exam_candidate c join exam e on e.id = c.exam_id join academic_year y on y.id = c.academic_year_id where c.person_id = ${personId} order by e.exam_date desc`;
    const myCls = can(u, 'CD_CLASS_ASSESSMENT_PRV', 'WRITE') ? new Set((await inchargeClasses(u, todayISO())).map((c) => c.id)) : new Set<string>();
    const rollOk = (r: Record<string, any>) => can(u, 'CD_EXAM_SETUP_PRV', 'WRITE') || (r.exam_scope === 'CLASS' && myCls.has(String(r.exam_class_id)));
    const result = (r: (typeof rows)[number]) => r.result_code === 'PASS' ? <Badge color="green">Pass</Badge> : r.result_code === 'FAIL' ? <Badge color="red">Failed</Badge> : <Badge color={STATUS_COLOR[r.result_code]}>{L('EXAM_RESULT', r.result_code)}</Badge>;
    return (
      <div className="card overflow-x-auto"><table className="tbl"><thead><tr><th>Date</th><th>Exam</th><th>Type</th><th>Academic Year</th><th>Total Marks</th><th>Obtained Marks</th><th>Grade Rating</th><th>Result</th><th>Published</th><th></th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}><td>{fmtDate(r.exam_date)}</td><td><Link className="link" href={`/exams/${r.exam_id}/result/${r.id}`}>{r.name}</Link></td>
            <td>{L('EXAM_TYPE', r.exam_type_code)}</td><td>{r.ay_name}</td>
            <td>{Number(r.max_total) || '—'}</td><td className="font-semibold">{r.total_marks ?? '—'}</td>
            <td>{r.grade_rating ? <Badge color="blue">{r.grade_rating}</Badge> : '—'}</td>
            <td>{result(r)}{r.promoted_flag === 'Y' && <div><Badge color="purple">Promoted{r.promoted_to ? ` to ${r.promoted_to}` : ''}</Badge></div>}</td>
            <td>{r.published_flag === 'Y' ? <Badge color="green">Published</Badge> : <Badge color="gray">Not yet</Badge>}</td>
            <td>{rollOk(r) && r.published_flag === 'Y' && (
              <form action={rollbackCandidate.bind(null, r.exam_id, r.id)}><Back to={back} />
                <ConfirmButton className="btn btn-sm" message={`Roll back the ${r.name} result of ${p.full_name}? The marks can then be changed${r.promoted_flag === 'Y' ? ' and the promotion is reversed' : ''}.`}>Roll back</ConfirmButton></form>)}</td>
          </tr>))}</tbody></table>
        {!rows.length && <Empty />}</div>
    );
  }

  async function Events() {
    const rows = await sql`select ep.*, e.name, e.start_date, e.event_type_code from event_participant ep join event e on e.id = ep.event_id where ep.person_id = ${personId} order by e.start_date desc`;
    return (
      <div className="card"><table className="tbl"><thead><tr><th>Date</th><th>Event</th><th>Type</th><th>Role</th><th>Achievement</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{fmtDate(r.start_date)}</td><td><Link className="link" href={`/events/${r.event_id}`}>{r.name}</Link></td><td>{L('EVENT_TYPE', r.event_type_code)}</td><td>{L('PARTICIPATION', r.participation_code)}</td><td>{r.achievement}</td></tr>)}</tbody></table>
        {!rows.length && <Empty />}</div>
    );
  }

  async function Classes() {
    const rows = await sql`select ci.*, y.name ay_name, (select name from class_f where id = ci.class_id order by effective_start_date desc limit 1) class_name,
      (select name from section_f where id = ci.section_id order by effective_start_date desc limit 1) section_name
      from class_incharge ci left join academic_year y on y.id = ci.academic_year_id where person_id = ${personId} order by start_date desc, ci.id desc`;
    const canManage = can(u, 'CD_CLASS_INCHARGE_PRV', 'WRITE');
    return (
      <div className="card"><div className="mb-2 flex justify-between"><h2 className="h2">Classes this staff member is in charge of</h2><Link href="/staff/incharges" className="btn btn-sm">Manage</Link></div>
        <table className="tbl"><thead><tr><th>Academic Year</th><th>Class</th><th>Section</th><th>From</th><th>To</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.id}><td>{r.ay_name ?? '—'}</td><td>{r.class_name}</td><td>{r.section_name ?? 'All sections'}</td><td>{fmtDate(r.start_date)}</td><td>{fmtDate(r.end_date)}</td>
            <td>{canManage && i === 0 && <form action={deleteIncharge.bind(null, r.id)}><Back to={back} /><ConfirmButton className="btn btn-sm" message="Delete this (latest) incharge assignment?">Delete latest</ConfirmButton></form>}</td></tr>)}</tbody></table>
        {!rows.length && <Empty />}</div>
    );
  }

}
