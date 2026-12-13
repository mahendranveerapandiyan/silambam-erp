import Link from 'next/link';
import type { SessionUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { isManual } from '@/lib/numbering';
import type { PersonKind } from '@/lib/people';
import { actionAndReasonOptions } from '@/lib/people';
import { DatedSelect } from '../DatedSelect';
import { NumberPreview } from '../NumberPreview';
import { numberPreviews } from '@/lib/numbering';
import { PageHeader, Flash, Field, Back } from '../ui';
import { PersonFields } from './PersonFields';
import { PhotoInput } from '../PhotoInput';
import { IdentificationFields, employerWatch } from './IdentificationFields';
import { AssignmentFields } from './AssignmentFields';
import { AorFields } from './AorFields';
import { hirePerson, submitAdmissionForm } from '@/app/(app)/people/actions';
import { userNameRule } from '@/lib/usernames';
import { UsernamePreview } from '../UsernamePreview';
import { SchoolRows, ExperienceRows, EducationRows } from './BackgroundFields';
import { PeriodCalc } from './PeriodCalc';
import { SiblingFields, ParentLogin } from './SiblingFields';
import { RequiredMarks } from '../RequiredMarks';
import { lookupOptions } from '@/lib/lookups';

/**
 * Hire Staff / Add New Student. With `request` (students only) it is the staff
 * Admission Form: the same fields, the user's own classes, and saving sends
 * the admission for approval instead of admitting at once.
 */
export async function HireForm({ u, kind, asOf, sp, request = false }: { u: SessionUser; kind: PersonKind; asOf: string; sp: Record<string, any>; request?: boolean }) {
  const stu = kind === 'STUDENT';
  const [manualPerson, manualAsg] = [await isManual(sql, u.enterpriseId, 'PERSON'), await isManual(sql, u.enterpriseId, kind)];
  const { actions, reasons } = await actionAndReasonOptions(u.enterpriseId, kind, 'HIRE');
  const defaultAction = actions[0]?.value;
  const previews = await numberPreviews(u.enterpriseId, kind, asOf);
  const watch = await employerWatch(u.enterpriseId, asOf, !stu);
  const staffRule = await userNameRule(u.enterpriseId, 'STAFF');
  // Students › Hire as Staff: the student's own person record is hired
  const fromId = !stu && typeof sp.from_student === 'string' ? sp.from_student : null;
  const [from] = fromId ? await sql`select p.id, p.person_number, a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = p.id order by effective_start_date desc limit 1) name
    from person p join assignment a on a.person_id = p.id and a.assignment_type = 'STUDENT' where p.id = ${fromId} and p.enterprise_id = ${u.enterpriseId}` : [];
  const [mediums, boards, levels, genders] = await Promise.all(['SCHOOL_MEDIUM', 'EDUCATION_BOARD', 'EDUCATION_LEVEL', 'GENDER'].map((t) => lookupOptions(t, asOf)));
  return (
    <div className="max-w-6xl">
      <PageHeader title={request ? 'Admission Form' : stu ? 'Add New Student' : from ? `Hire ${from.name} as Staff` : 'Hire Staff'}
        subtitle={request ? 'Fill in the admission – it is sent for approval and the student is admitted once it is approved. Only your own classes are offered.' : undefined}
        actions={<Link href={request ? '/approvals/requests' : stu ? '/students' : '/staff'} className="btn">{request ? 'My Requests' : 'Back'}</Link>} />
      <Flash sp={sp} />
      <form action={request ? submitAdmissionForm : hirePerson.bind(null, kind)} className="space-y-4">
        <Back to={request ? '/students/admission-form' : stu ? '/students/new' : from ? `/staff/new?from_student=${from.id}` : '/staff/new'} />
        {from && (
          <div className="card border-sky-300 bg-sky-50 text-sm" data-from-student>
            <input type="hidden" name="from_student" value={String(from.id)} />
            Hiring student <b>{from.name}</b> ({from.assignment_number}) as staff. Their personal details, photo and identification are kept. On saving, the student record is
            <b> withdrawn from the hire date</b> (reason “Joined as staff”). This can be undone from the staff profile while the staff record has no activity.
          </div>
        )}
        <div className="card">
          <h2 className="h2">{stu ? 'Admission' : 'Hire'} Details</h2>
          <div className="grid-form">
            <Field label={`${stu ? 'Admission' : 'Hire'} Date *`}><input type="date" name="hire_date" defaultValue={asOf} required className="input" /></Field>
            {manualAsg
              ? <Field label={`${stu ? 'Student' : 'Staff'} Number *`}><input name="assignment_number" required className="input" /></Field>
              : request
                ? <Field label="Student Number"><input value="Assigned when approved" readOnly className="input bg-slate-50" /></Field>
                : <Field label={`${stu ? 'Student' : 'Staff'} Number`} help="Generated automatically when you save"><NumberPreview previews={previews} dateField="hire_date" /></Field>}
            <Field label="Action *"><DatedSelect name="action_id" options={actions} dateField="hire_date" value={defaultAction} required empty={false} /></Field>
            {manualPerson && <Field label="Person Number *"><input name="person_number" className="input" /></Field>}
            <Field label="Action Reason"><DatedSelect name="action_reason_code" options={reasons} dateField="hire_date" parentField="action_id" value={stu ? 'NEW_ADMISSION' : 'HIRE'} /></Field>
            <Field label="Existing Person No. (optional)" help={stu ? 'If this person is already in the system (e.g. a staff member\'s record)' : 'e.g. a senior student joining as staff – reuses their personal record'}>
              <input name="existing_person_number" defaultValue={from?.person_number ?? ''} readOnly={!!from} className={`input ${from ? 'bg-slate-50' : ''}`} placeholder="Leave empty for a new person" />
            </Field>
          </div>
        </div>
        <div className="card">
          <h2 className="h2">Assignment</h2>
          <div className="grid-form"><AssignmentFields u={u} kind={kind} dateField="hire_date" part="main" /></div>
        </div>
        {!stu && (
          <div className="card" data-terms>
            <h2 className="h2">Probation &amp; Notice Period</h2>
            <p className="muted mb-3">In days or months. The probation end date is worked out from the hire date (you can change it). The notice period is used to work out the last working date on resignation and termination.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <PeriodCalc startName="hire_date" start={asOf} prefix="pb" value={6} unit="MONTHS" periodLabel="Probation Period" endLabel="Probation End Date" endName="pb_end" />
              <label className="block"><span className="label">Notice Period</span>
                <div className="flex gap-2"><input type="number" name="nt_value" min={0} max={3650} step={1} defaultValue={30} className="input w-24" aria-label="Notice Period value" />
                  <select name="nt_unit" defaultValue="DAYS" className="input w-28" aria-label="Notice Period unit"><option value="DAYS">Days</option><option value="MONTHS">Months</option></select></div>
              </label>
            </div>
          </div>
        )}
        {stu && (
          <div className="card">
            <h2 className="h2">Fees</h2>
            <div className="grid-form">
              <AssignmentFields u={u} kind={kind} dateField="hire_date" part="fees" />
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="generate_fees" value="Y" defaultChecked /> Generate this academic year&apos;s fees (admission + tuition)</label>
            </div>
            <p className="muted mt-2">The Fee Amount here is the first preference; when empty, the amount comes from Fee Structures.</p>
          </div>
        )}
        <div className="card">
          <h2 className="h2">Areas of Responsibility</h2>
          <p className="muted mb-3">{stu ? 'Optional. Student responsibilities are given for an academic year, with dates inside that year.' : 'Optional. Staff responsibilities are date based.'} The list comes from Configuration › Lookups › {stu ? 'Student' : 'Staff'} Area of Responsibility.</p>
          <AorFields kind={kind} enterpriseId={u.enterpriseId} asOf={asOf} />
        </div>
        {!from && <><div className="card">
          <h2 className="h2">Personal Details</h2>
          <p className="muted mb-3">Ignored when an existing person number is given.</p>
          <div className="grid-form">
            <PersonFields asOf={asOf} enterpriseId={u.enterpriseId} kind={kind} dateField="hire_date" />
            <Field label="Photo"><PhotoInput /></Field>
          </div>
        </div>
        <div className="card">
          <h2 className="h2">Identification *</h2>
          <p className="muted mb-3">At least one identity document is required. The types offered depend on the country of the legal employer (Configuration › Lookups › Identification Type). The same document cannot be recorded for two people.</p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5"><IdentificationFields prefix="id1" asOf={asOf} required watch={watch} /></div>
          <details className="mt-3"><summary className="cursor-pointer text-sm font-medium">+ Add a second document (optional)</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-3 lg:grid-cols-5"><IdentificationFields prefix="id2" asOf={asOf} watch={watch} /></div></details>
          <p className="muted mt-2">Not required when an existing person number is given and that person already has identification.</p>
        </div></>}
        {stu ? (
          <div className="card">
            <h2 className="h2">School Details</h2>
            <p className="muted mb-3">The schools the student studies / studied in (optional) – add as many as needed. The percentage is worked out from the marks.</p>
            <SchoolRows mediums={mediums} boards={boards} startWithOne />
          </div>
        ) : (
          <>
            <div className="card">
              <h2 className="h2">Previous Work Experience</h2>
              <p className="muted mb-3">Optional – add each earlier job. Years of experience are worked out from the dates.</p>
              <ExperienceRows />
            </div>
            <div className="card">
              <h2 className="h2">Education</h2>
              <p className="muted mb-3">From school to college – add each qualification.</p>
              <EducationRows levels={levels} />
            </div>
          </>
        )}
        {stu ? (
          <>
            <div className="card">
              <h2 className="h2">Siblings</h2>
              <p className="muted mb-3">Brothers and sisters. A sibling already studying with us is searched and linked – their parent details and parent login are used for this student too.</p>
              <SiblingFields genders={genders} fillParents />
            </div>
            <div className="card">
              <h2 className="h2">Parents / Guardian</h2>
              <RequiredMarks enterpriseId={u.enterpriseId} page="STUDENT_PARENTS" />
              <div className="grid gap-3 md:grid-cols-3">
                {['Father', 'Mother', 'Guardian'].map((r) => (
                  <div key={r} className="space-y-2 rounded-md bg-black/[0.03] p-3">
                    <div className="text-sm font-semibold">{r}</div>
                    <input name={`${r.toLowerCase()}_name`} placeholder="Name" className="input" />
                    <input name={`${r.toLowerCase()}_phone`} placeholder="Phone" type="tel" className="input" />
                    <input name={`${r.toLowerCase()}_email`} placeholder="Email" type="email" className="input" />
                    <input name={`${r.toLowerCase()}_occupation`} placeholder="Occupation" className="input" />
                    <label className="flex items-center gap-1 text-xs"><input type="radio" name="primary_contact" value={r.toUpperCase()} defaultChecked={r === 'Father'} /> Primary contact</label>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <h2 className="h2">Portal Login</h2>
              <ParentLogin />
              <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="student_login" value="Y" /> Also create a student login (user name = student number; password = the parent&apos;s temporary password)</label>
            </div>
          </>
        ) : (
          <div className="card">
            <h2 className="h2">Application Login</h2>
            <div className="grid-form">
              <Field label="Username" help="Set automatically – Configuration › User Name Rules"><UsernamePreview method={staffRule.method_code} separator={staffRule.separator} /></Field>
              <Field label="Temporary Password" help="Leave empty to hire without a login"><input name="login_password" type="password" className="input" autoComplete="new-password" /></Field>
              <div className="space-y-1 pt-5 text-sm">
                {[['INCHARGE', 'Class Incharge'], ['STAFF', 'Staff'], ['ACCOUNTANT', 'Accountant']].map(([v, l]) => (
                  <label key={v} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" name="login_roles" value={v} defaultChecked={v === 'STAFF'} /> {l}</label>
                ))}
              </div>
            </div>
          </div>
        )}
        <button className="btn btn-primary">{request ? 'Submit for Approval' : stu ? 'Add Student' : 'Hire'}</button>
      </form>
    </div>
  );
}
