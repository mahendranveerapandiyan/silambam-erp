import Link from 'next/link';
import type { SessionUser } from '@/lib/auth';
import { can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { selectedPeople } from '@/lib/massActions';
import { actionAndReasonOptions, actionByType, type PersonKind } from '@/lib/people';
import { datedLookupOptions, datedRefOptions } from '@/lib/dt';
import { myClasses } from '@/lib/scope';
import { leavingReasons } from '@/lib/separation';
import type { Result } from '@/lib/bulkPeople';
import { fmtDateTime, todayISO } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Field, Select, Empty, s } from '../ui';
import { ShowFor, ConfirmButton } from '../client';
import { DatedSelect } from '../DatedSelect';
import { runMass } from '@/app/(app)/people/massActions';

/** Directory › Mass action: do one thing for all the ticked students / staff. */
export async function MassAction({ u, kind, sp }: { u: SessionUser; kind: PersonKind; sp: Record<string, any> }) {
  const stu = kind === 'STUDENT';
  const base = stu ? '/students' : '/staff';
  const E = u.enterpriseId;
  const today = todayISO();
  const jobId = s(sp.job);
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and enterprise_id = ${E} and person_kind = ${kind} and job_type = 'MASS'` : [];
  const ids = ([] as string[]).concat(sp.ids ?? []).map(String);
  const people = await selectedPeople(u, kind, ids);
  const canAct = can(u, stu ? 'CD_STUDENT_ACTION_PRV' : 'CD_STAFF_ACTION_PRV', 'WRITE');
  const { actions, reasons } = await actionAndReasonOptions(E, kind, 'OTHER');
  const D = (name: string, options: any[], extra: Record<string, any> = {}) => <DatedSelect name={name} options={options} dateField="effective_date" empty="— keep as is —" {...extra} />;
  const results = (job?.results ?? null) as Result[] | null;
  const promotion = stu ? await actionByType(E, 'STUDENT', 'PROMOTION', today) : null;
  const years = stu ? await sql`select id, name from academic_year where enterprise_id = ${E} order by start_date desc` : [];
  // what the bulk promotion would do for the ticked students
  const gradeMix = stu && people.length ? await sql`select g.name cur, (select n.name from student_grade_f n where n.id = g.next_grade_id and ${today}::date between n.effective_start_date and n.effective_end_date) next, count(*)::int n
    from assignment a join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    left join student_grade_f g on g.id = af.student_grade_id and ${today}::date between g.effective_start_date and g.effective_end_date
    where a.assignment_type = 'STUDENT' and a.person_id in ${sql(people.map((p) => String(p.person_id)))} group by g.name, g.next_grade_id, g.sequence_no order by g.sequence_no nulls first, g.name` : [];
  const recent = await sql`select id, title, creation_date, created_by, jsonb_array_length(results) n from bulk_job where enterprise_id = ${E} and person_kind = ${kind} and job_type = 'MASS' order by id desc limit 8`;
  const exportHref = `/api/people-export?${new URLSearchParams([['kind', kind], ...people.map((p) => ['ids', String(p.person_id)])])}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={`Mass Action – ${stu ? 'Students' : 'Staff'}`} subtitle="Do the same thing for all the people ticked in the directory. Each one is done on its own, so one failure does not stop the others."
        actions={<Link href={base} className="btn">Back to directory</Link>} />
      <Flash sp={sp} />
      {results && (
        <div className="card mb-4" data-mass-results>
          <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">{job.title}</h2>
            <Badge color="green">{results.filter((r) => r.ok).length} done</Badge>{results.some((r) => !r.ok) && <Badge color="red">{results.filter((r) => !r.ok).length} failed</Badge>}
            <a className="btn btn-sm ml-auto" href={`/api/bulk/${job.id}`}>Download results</a></div>
          <table className="tbl text-sm"><tbody>{results.map((r) => (
            <tr key={r.row} className={r.ok ? '' : 'bg-red-50'}><td>{r.personId ? <Link className="link" href={`${base}/${r.personId}`}>{r.name}</Link> : r.name}</td><td className="text-xs">{r.number}</td>
              <td>{r.ok ? <Badge color="green">Done</Badge> : <Badge color="red">Failed</Badge>}</td><td className="text-xs">{r.message}{r.login ? ` · login ${r.login}` : ''}{r.password ? ' · password in the results file' : ''}</td></tr>))}</tbody></table>
        </div>
      )}
      {!people.length ? (!results && <div className="card">Nothing is ticked. Go to the <Link className="link" href={base}>{stu ? 'Student' : 'Staff'} Directory</Link>, tick the people and press <b>Mass action</b>.</div>) : (
        <form action={runMass.bind(null, kind)} className="card space-y-4" data-mass-form>
          <Back to={`${base}/mass?${new URLSearchParams(people.map((p) => ['ids', String(p.person_id)]))}`} />
          {people.map((p) => <input key={p.person_id} type="hidden" name="ids" value={String(p.person_id)} />)}
          <div><div className="label">{people.length} {stu ? 'student(s)' : 'staff member(s)'} ticked</div>
            <div className="max-h-28 overflow-auto text-sm">{people.map((p) => `${p.full_name} (${p.assignment_number})`).join(' · ')}</div></div>
          <Field label="What to do *">
            <select name="mass_action" className="input max-w-md" defaultValue={canAct ? 'ASSIGNMENT' : 'NOTIFY'}>
              {canAct && <option value="ASSIGNMENT">{stu ? 'Assignment action – transfer, class change, promote, suspend, withdraw …' : 'Assignment action – transfer, promotion, department / job change …'}</option>}
              {stu && canAct && <option value="PROMOTE">Promote to the next grade</option>}
              {!stu && canAct && <option value="TERMINATE">Terminate</option>}
              <option value="NOTIFY">Send a notification</option>
              <option value="LOGINS">{stu ? 'Create parent logins (mobile number) where missing' : 'Create logins where missing'}</option>
              <option value="EXPORT">Export to Excel</option>
              <option value="EXCEL_UPDATE">Correct / update in Excel</option>
            </select>
          </Field>
          <ShowFor select="mass_action" />
          {canAct && (
            <div data-show-for-mass_action="ASSIGNMENT" className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Action *"><DatedSelect name="action_id" options={actions} dateField="effective_date" required empty="Choose…" /></Field>
                <Field label="Effective Date *"><input type="date" name="effective_date" defaultValue={today} required className="input" /></Field>
                <Field label="Reason"><DatedSelect name="action_reason_code" options={reasons} dateField="effective_date" parentField="action_id" /></Field>
                <Field label="Comments"><input name="comments" className="input" /></Field>
              </div>
              <p className="muted">Change only what you fill in below – everything left as “keep as is” stays as each person has it. A withdrawal / termination action ignores these.</p>
              <div className="grid gap-3 sm:grid-cols-4">
                {stu ? <>
                  <Field label="Class › Section"><Select name="class_section" options={(await myClasses(u, today)).map((c) => ({ value: `${c.class_id}:${c.section_id}`, label: c.label }))} empty="— keep as is —" /></Field>
                  <Field label="Grade / Level">{D('student_grade_id', await datedRefOptions('student-grades', E))}</Field>
                  <Field label="Academic Year">{D('academic_year_id', (await sql`select id, name, start_date, end_date from academic_year where enterprise_id = ${E} order by start_date desc`).map((y) => ({ value: String(y.id), label: y.name, start: y.start_date, end: y.end_date })))}</Field>
                  <Field label="House">{D('house_id', await datedRefOptions('houses', E))}</Field>
                  <Field label="Fee Frequency">{D('fee_frequency_code', (await datedLookupOptions('FEE_FREQUENCY')).filter((o) => o.value !== 'ONE_TIME'))}</Field>
                  <Field label="Fee Amount" help="per installment"><input name="fee_amount" type="number" min="0" step="0.01" className="input" placeholder="keep as is" /></Field>
                </> : <>
                  <Field label="Business Unit">{D('business_unit_id', await datedRefOptions('business-units', E))}</Field>
                  <Field label="Branch">{D('branch_id', await datedRefOptions('branches', E))}</Field>
                  <Field label="Location">{D('location_id', await datedRefOptions('locations', E))}</Field>
                  <Field label="Department">{D('department_id', await datedRefOptions('departments', E))}</Field>
                  <Field label="Job">{D('job_id', await datedRefOptions('jobs', E))}</Field>
                  <Field label="Position">{D('position_id', await datedRefOptions('positions', E))}</Field>
                  <Field label="Grade">{D('staff_grade_id', await datedRefOptions('staff-grades', E))}</Field>
                  <Field label="Employment Type">{D('employment_type_code', await datedLookupOptions('EMPLOYMENT_TYPE'))}</Field>
                </>}
              </div>
            </div>
          )}
          {stu && canAct && (
            <div data-show-for-mass_action="PROMOTE" className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Action *"><DatedSelect name="promote_action_id" options={actions} dateField="promote_date" required empty="Choose…" value={promotion ? String(promotion.id) : undefined} /></Field>
                <Field label="Effective Date *"><input type="date" name="promote_date" defaultValue={today} required className="input" /></Field>
                <Field label="Academic Year"><select name="promote_year" className="input" defaultValue="AUTO">
                  <option value="AUTO">The year of the effective date</option><option value="">— keep as is —</option>
                  {years.map((y) => <option key={y.id} value={String(y.id)}>{y.name}</option>)}</select></Field>
                <Field label="Comments"><input name="promote_comments" className="input" /></Field>
              </div>
              <p className="muted">Each student moves to the <b>Next Grade</b> of their current grade (Setup › Student Grades). Class, section, fees and the rest stay as they are. Students whose grade has no next grade are listed as failed, so you can do them on their own page.</p>
              {gradeMix.length > 0 && <table className="tbl text-sm max-w-xl" data-promote-preview><thead><tr><th>Current grade</th><th>Moves to</th><th>Students</th></tr></thead>
                <tbody>{gradeMix.map((g) => <tr key={`${g.cur}`} className={g.next ? '' : 'bg-red-50'}><td>{g.cur ?? '— no grade —'}</td><td>{g.next ?? 'no next grade set'}</td><td>{g.n}</td></tr>)}</tbody></table>}
            </div>
          )}
          {!stu && canAct && (
            <div data-show-for-mass_action="TERMINATE" className="grid gap-3 sm:grid-cols-4">
              <Field label="Notification Date *"><input type="date" name="notification_date" defaultValue={today} required className="input" /></Field>
              <Field label="Last Working Date" help="Empty = each one's notice period from the notification date"><input type="date" name="last_working_date" className="input" /></Field>
              <Field label="Reason"><Select name="reason_code" options={await leavingReasons(today)} empty="—" /></Field>
              <Field label="Rehire Recommendation *"><select name="rehire_eligible" required className="input" defaultValue=""><option value="" disabled>Choose…</option><option value="Y">Yes</option><option value="N">No</option></select></Field>
              <Field label="Comments" className="sm:col-span-4"><input name="comments" className="input" /></Field>
            </div>
          )}
          <div data-show-for-mass_action="NOTIFY" className="grid gap-3 sm:grid-cols-4">
            <Field label="Title *" className="sm:col-span-2"><input name="title" required className="input" placeholder="e.g. Practice moved to 6 pm tomorrow" /></Field>
            {stu && <Field label="Send to"><select name="to" className="input"><option value="BOTH">Students and parents</option><option value="PARENTS">Parents only</option><option value="STUDENTS">Students only</option></select></Field>}
            <Field label="Message" className="sm:col-span-4"><textarea name="body" rows={3} className="input" /></Field>
          </div>
          <div data-show-for-mass_action="LOGINS"><p className="text-sm">{stu ? 'For each student without a parent login: the user name is the primary contact’s mobile number; if that number already has a parent login, the student is added to it.' : 'For each staff member without a login: the user name follows User Name Rules, with the Staff role.'} Temporary passwords are in the results file.</p></div>
          <div data-show-for-mass_action="EXCEL_UPDATE" className="space-y-2"><p className="text-sm">Download the ticked people with their current details, change the cells and choose Correct or Update on each changed row, then upload the sheet on the Correct &amp; Update page.</p>
            <div className="flex gap-2"><a className="btn btn-primary" href={`/api/people-update?${new URLSearchParams([['kind', kind], ...people.map((p) => ['ids', String(p.person_id)])])}`} data-update-ticked>Download current data</a>
              <Link className="btn" href={`${base}/excel-update?${new URLSearchParams(people.map((p) => ['ids', String(p.person_id)]))}`}>Open Correct &amp; Update page</Link></div></div>
          <div data-show-for-mass_action="EXPORT"><a className="btn btn-primary" href={exportHref} data-export>Download Excel</a></div>
          <div data-show-for-mass_action="ASSIGNMENT,PROMOTE,TERMINATE,NOTIFY,LOGINS"><ConfirmButton className="btn btn-primary" message={`Do this for ${people.length} ${stu ? 'student(s)' : 'staff member(s)'}?`}>Run for {people.length}</ConfirmButton></div>
        </form>
      )}
      <div className="card mt-4"><h2 className="h2">Earlier mass actions</h2>
        {recent.length ? <table className="tbl text-sm"><tbody>{recent.map((r) => <tr key={r.id}><td><Link className="link" href={`${base}/mass?job=${r.id}`}>{r.title}</Link></td><td>{r.n} people</td><td>{fmtDateTime(r.creation_date)} · {r.created_by}</td></tr>)}</tbody></table> : <Empty>None yet.</Empty>}
      </div>
    </div>
  );
}
