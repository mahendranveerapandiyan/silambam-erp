import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { lk } from '@/lib/lookups';
import { eligibleStudents, examFeeFor } from '@/lib/exams';
import { examOptions } from '@/lib/examOptions';
import { studentScopeSql, seesAllStudents } from '@/lib/scope';
import { fmtDate, money, todayISO } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, Select, Tabs, STATUS_COLOR, type SP, here } from '@/components/ui';
import { CheckAll, ConfirmButton, ShowFor } from '@/components/client';
import { assignCandidates, removeCandidate, removeCandidates, notifyExamStaff, publishResults, rollbackResults, saveReportFields } from '../actions';
import { examReport, availableFields } from '@/lib/examReport';
import { deleteExam } from '../setupActions';
import { examGrades, examSubjects, evaluatorGrades } from '@/lib/examSetup';
import { canManageExam } from '@/lib/examAccess';
import { LoadTab } from './LoadTab';
import { staffHoliday } from '@/lib/calendar';
import { printsAll } from '@/lib/marksheets';
import { MarksheetsTab } from './MarksheetsTab';
import { VisibilityTab } from './VisibilityTab';

export default async function ExamPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_EXAM_SETUP_PRV', 'CD_EXAM_CANDIDATE_PRV', 'CD_EXAM_EXAMINER'], 'READ');
  const { id } = await params;
  const sp = await searchParams;
  const [exam] = await sql`select e.*, y.name ay_name, (select name from academic_year p where p.id = e.promotion_ay_id) promotion_ay_name, (select name from grading_scale g where g.id = e.grading_scale_id) grading_name
    from exam e join academic_year y on y.id = e.academic_year_id where e.id = ${id} and e.enterprise_id = ${u.enterpriseId}`;
  if (!exam) notFound();
  const asOf = await getAsOf();
  const L = await lk();
  const tab = typeof sp.tab === 'string' ? sp.tab : 'candidates';
  const back = here(`/exams/${id}`, sp);
  const admin = can(u, 'CD_EXAM_SETUP_PRV', 'WRITE');
  const manage = await canManageExam(u, exam);   // administrators, or the incharge of a class assessment's class
  // grades this user examines – they see those students even outside their own classes
  const myGrades = (await sql`select grade_id from exam_examiner where exam_id = ${id} and person_id = ${u.personId ?? 0}`).map((r) => String(r.grade_id));
  if (!can(u, 'CD_EXAM_SETUP_PRV') && !can(u, 'CD_EXAM_CANDIDATE_PRV') && !manage && !myGrades.length) notFound();
  const canMarks = can(u, 'CD_EXAM_CANDIDATE_PRV', 'WRITE') || admin;
  if (exam.status_code === 'DRAFT') redirect(`/exams/${id}/setup?step=${Math.min(8, Number(exam.setup_step) + 1)}`);
  const grades = await examGrades(id, exam.exam_date);
  const subjects = await examSubjects(id);
  const mine = await evaluatorGrades(u, id);
  const closed = ['PUBLISHED', 'CANCELLED'].includes(exam.status_code);
  const today = todayISO();
  const cands = await sql`
    select c.*, a.assignment_number, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select name from student_grade_f g where g.id = c.current_grade_id order by effective_start_date desc limit 1) grade_name,
      d.amount fee_amount, d.payment_status fee_status, ex.section_id,
      (select concat_ws(' › ', (select cf.name from class_f cf where cf.id = sf.class_id order by effective_start_date desc limit 1), sf.name) from section_f sf where sf.id = ex.section_id order by sf.effective_start_date desc limit 1) section_name
    from exam_candidate c join assignment a on a.id = c.assignment_id
    left join exam xe on xe.id = c.exam_id
    left join assignment_f ex on ex.id = a.id and xe.exam_date between ex.effective_start_date and ex.effective_end_date
    left join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    left join fee_demand_v d on d.id = c.fee_demand_id
    where c.exam_id = ${id} ${myGrades.length && !admin
      ? sql`and (c.current_grade_id in ${sql(myGrades)} or exists (select 1 where true ${studentScopeSql(u, today)}))`
      : studentScopeSql(u, today)}
    order by full_name`;
  const rules = [
    grades.length ? `Grades: ${grades.map((g) => g.name).join(', ')}` : 'Any grade', exam.min_attendance_pct !== null && `Attendance ≥ ${exam.min_attendance_pct}%`,
    exam.fees_cleared_flag === 'Y' && 'Fees cleared', exam.min_months_in_grade !== null && `≥ ${exam.min_months_in_grade} months in grade`,
    exam.min_age !== null && `Age ≥ ${exam.min_age}`, exam.exam_type_code === 'GRADE_EXAM' && 'One grade exam per year',
    exam.grading_name && `Grading: ${exam.grading_name}`,
    exam.outcome_code === 'PROMOTE' ? `Promotes: ${grades.map((g) => `${g.name} → ${g.target_name ?? '?'}`).join(', ') || 'to the next grade'}${exam.promotion_date ? ` · from ${fmtDate(exam.promotion_date)} into ${exam.promotion_ay_name}` : ''}` : 'Result recorded on the profile only',
  ].filter(Boolean);
  const canAssign = manage || can(u, 'CD_EXAM_CANDIDATE_PRV', 'WRITE');
  const canMs = printsAll(u) || can(u, 'CD_MARKSHEET_PRV');
  const tabs: [string, string][] = [['candidates', `Candidates (${cands.length})`], ...(canAssign ? [['eligible', 'Assign Students'] as [string, string]] : []), ['results', 'Marks & Results'], ['report', 'Report'], ...(canMs ? [['marksheets', 'Marksheets'] as [string, string]] : []), ['visibility', 'Visibility'], ['subjects', `Subjects (${subjects.length})`], ...(manage ? [['load', 'Load Results (Excel)'] as [string, string]] : [])];

  return (
    <div className="max-w-7xl">
      <PageHeader title={exam.name}
        subtitle={<>{exam.exam_scope === 'CLASS' && <><Badge color="purple">Class assessment</Badge> · </>}{L('EXAM_TYPE', exam.exam_type_code)} · {exam.ay_name} · {fmtDate(exam.exam_date)} · <Badge color={exam.status_code === 'PUBLISHED' ? 'green' : 'blue'}>{L('EXAM_STATUS', exam.status_code)}</Badge></>}
        actions={<>{manage && exam.status_code === 'SCHEDULED' && <form action={notifyExamStaff.bind(null, id)}><Back to={back} /><ConfirmButton className="btn" message="Remind the class incharges and examiners of this exam's grades to assign their students?">Notify staff</ConfirmButton></form>}{manage && <Link href={`/exams/${id}/copy`} className="btn">Copy exam</Link>}{(can(u, 'CD_EXAM_SETUP_PRV') || manage) && <Link href={`/exams/${id}/setup?step=1`} className="btn">{manage && !closed ? '✎ Exam Setup' : 'Exam Setup'}</Link>}<Link href="/exams" className="btn">All exams</Link></>} />
      <Flash sp={sp} />
      {await (async () => {
        // Calendar: a holiday on the exam date (whole school or the exam's business unit)
        const h = await staffHoliday(u.enterpriseId, exam.exam_date, exam.business_unit_id ? String(exam.business_unit_id) : null);
        return h ? <div className="card mb-4 border-red-200 bg-red-50 text-sm" data-exam-holiday>📅 {fmtDate(exam.exam_date)} is a holiday in the calendar: <b>{h}</b>. Check the exam date.</div> : null;
      })()}
      {rules.length > 0 && <div className="mb-3 flex flex-wrap gap-2 text-xs">{rules.map((r) => <Badge key={r as string} color="gray">{r}</Badge>)}</div>}
      <Tabs tabs={tabs} active={tab} base={`/exams/${id}`} />
      {tab === 'candidates' && <Candidates />}
      {tab === 'eligible' && canAssign && <Eligible />}
      {tab === 'results' && <Results />}
      {tab === 'report' && <Report />}
      {tab === 'marksheets' && canMs && <MarksheetsTab u={u} exam={exam} back={back} />}
      {tab === 'visibility' && <VisibilityTab exam={exam} back={back} manage={manage} />}
      {tab === 'subjects' && <Subjects />}
      {tab === 'load' && manage && <LoadTab exam={exam} job={typeof sp.job === 'string' ? sp.job : null} />}
      {manage && exam.status_code !== 'PUBLISHED' && !cands.some((c) => c.published_flag === 'Y') && (
        <form action={deleteExam.bind(null, id)} className="mt-6"><Back to={back} />
          <ConfirmButton className="btn btn-danger btn-sm" message={`Delete the exam ${exam.name}${cands.length ? ` with its ${cands.length} assigned student(s) and their marks? Unpaid exam fees are cancelled` : ''}? This cannot be undone.`}>Delete exam</ConfirmButton>
          <span className="muted ml-2">Possible until results are published.</span></form>)}
    </div>
  );

  async function Report() {
    const fields = (exam.report_fields ?? []) as string[];
    const data = await examReport(u, exam, fields);
    const all = await availableFields(u.enterpriseId);
    const num = (k: string) => k.startsWith('sub_') || ['total', 'pct', 'attendance', 'age'].includes(k);
    return (
      <div className="space-y-3" data-exam-report>
        <form action={saveReportFields.bind(null, id)} className="card">
          <Back to={`/exams/${id}?tab=report`} />
          <details open={!fields.length ? undefined : false}><summary className="cursor-pointer text-sm font-medium">Add fields to the report ({fields.length} added)</summary>
            <div className="mt-2 grid gap-1 text-sm sm:grid-cols-3 lg:grid-cols-4">{all.map((f) => <label key={f.key} className="flex items-center gap-2"><input type="checkbox" name="fields" value={f.key} defaultChecked={fields.includes(f.key)} /> {f.label}</label>)}</div>
            <button className="btn btn-sm mt-3">Save columns</button>
          </details>
        </form>
        <div className="card overflow-x-auto">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-slate-600">{data.rows.length} student(s){admin ? '' : ' – your students'}</span>
            <a className="btn btn-sm" href={`/api/exams/${id}/report`}>Download Excel</a></div>
          <table className="tbl text-sm"><thead><tr>{data.columns.map((c) => <th key={c.key} className={num(c.key) ? 'text-right' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>{data.rows.map((r, i) => <tr key={i}>{data.columns.map((c) => <td key={c.key} className={num(c.key) ? 'text-right tabular-nums' : ''}>{r[c.key] ?? '—'}</td>)}</tr>)}</tbody></table>
          {!data.rows.length && <Empty>No students on this exam{admin ? '' : ' from your classes'}.</Empty>}
        </div>
      </div>
    );
  }

  async function Candidates() {
    // incharges remove their own students; administrators anyone
    const mine = seesAllStudents(u) ? null : new Set((await sql`select a.person_id from assignment a
      join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
      where a.assignment_type = 'STUDENT' and a.person_id in ${sql(cands.length ? cands.map((c) => String(c.person_id)) : ['0'])} ${studentScopeSql(u, todayISO())}`).map((r) => String(r.person_id)));
    const removable = (c: any) => !closed && canAssign && c.result_code === 'PENDING' && c.published_flag !== 'Y' && (!mine || mine.has(String(c.person_id)));
    const anyRemovable = cands.some(removable);
    return (
      <form action={removeCandidates.bind(null, id)} className="card overflow-x-auto" data-candidates>
        <Back to={back} />
        {anyRemovable && <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <ConfirmButton className="btn btn-sm" message="Remove the ticked students from this exam? Their unpaid exam fees are cancelled; a paid fee stops the removal of that student.">Remove selected</ConfirmButton>
          <span className="muted">Tick students to take them out of the exam – their unpaid exam fee is cancelled too.{mine ? ' You can remove the students of your classes.' : ''}</span></div>}
        <table className="tbl"><thead><tr>{anyRemovable && <th><CheckAll name="cand" /></th>}<th>Student</th><th>Grade at assignment</th><th>Exam Fee</th><th>Marks</th><th>%</th><th>Result</th><th>Assigned by</th><th></th></tr></thead>
          <tbody>{cands.map((c) => (
            <tr key={c.id}>
              {anyRemovable && <td>{removable(c) && <input type="checkbox" name="cand" value={c.id} aria-label={`Tick ${c.full_name}`} />}</td>}
              <td><Link className="link" href={`/students/${c.person_id}`}>{c.full_name}</Link><div className="text-xs text-gray-500">{c.assignment_number}</div></td>
              <td>{c.grade_name}</td>
              <td>{c.fee_amount ? <>{money(c.fee_amount)} <Badge color={STATUS_COLOR[c.fee_status]}>{L('FEE_PAYMENT_STATUS', c.fee_status)}</Badge></> : '—'}</td>
              <td>{c.total_marks}</td><td>{c.percentage}</td>
              <td><Badge color={STATUS_COLOR[c.result_code]}>{L('EXAM_RESULT', c.result_code)}</Badge>{c.promoted_flag === 'Y' && <Badge color="purple">Promoted</Badge>}{c.reinstated_flag === 'Y' && <Badge color="amber">Same grade, next year</Badge>}</td>
              <td className="text-xs">{c.assigned_by}</td>
              <td>{removable(c) && <button className="btn btn-sm" formAction={removeCandidate.bind(null, id, c.id)} data-confirm="Remove this candidate? The unpaid exam fee is cancelled.">Remove</button>}</td>
            </tr>))}</tbody></table>
        {!cands.length && <Empty>No candidates yet. Use “Assign Students”.</Empty>}
      </form>
    );
  }

  async function Eligible() {
    if (closed) return <div className="card muted">This exam is closed.</div>;
    const list = await eligibleStudents(u, exam);
    const fees = new Map<string, number | null>();
    for (const s of list) { const k = String(s.student_grade_id); if (!fees.has(k)) fees.set(k, await examFeeFor(exam, s.student_grade_id)); }
    const open = list.filter((s) => !s.assigned);
    return (
      <form action={assignCandidates.bind(null, id)} className="card overflow-x-auto">
        <Back to={back} />
        <p className="muted mb-2">{open.filter((s) => s.eligible).length} eligible of {open.length} active students{seesAllStudents(u) ? '' : ' in your classes'}. Selected students are assigned and their exam fee is added to their fee page.</p>
        <table className="tbl"><thead><tr><th><CheckAll name="person" /></th><th>Student</th><th>Grade</th>{list[0]?.checks.map((c) => <th key={c.label}>{c.label}</th>)}<th>Exam Fee</th></tr></thead>
          <tbody>{open.map((s) => (
            <tr key={s.person_id} className={s.eligible ? '' : 'bg-red-50/50'}>
              <td><input type="checkbox" name="person" value={s.person_id} disabled={!s.eligible && !admin} /></td>
              <td>{s.full_name}<div className="text-xs text-gray-500">{s.assignment_number}</div></td><td>{s.grade_name}</td>
              {s.checks.map((c) => <td key={c.label} className={c.ok ? 'text-green-700' : 'font-semibold text-red-700'}>{c.ok ? '✓' : '✕'} <span className="text-xs">{c.detail}</span></td>)}
              <td>{fees.get(String(s.student_grade_id)) != null ? money(fees.get(String(s.student_grade_id))) : <span className="text-xs text-amber-700">not set</span>}</td>
            </tr>))}</tbody></table>
        {!open.length && <Empty>Everyone is already assigned or no active students match.</Empty>}
        {open.length > 0 && <div className="mt-3 flex items-center gap-3">
          <button className="btn btn-primary">Assign Selected</button>
          {admin && <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="override" value="Y" /> Administrator override (ignore rules except one-grade-exam-per-year)</label>}
        </div>}
      </form>
    );
  }

  async function Results() {
    const marks = await sql`select m.* from exam_mark m join exam_candidate c on c.id = m.candidate_id where c.exam_id = ${id}`;
    const taken = new Set((await sql`select x.candidate_id, x.exam_subject_id from exam_candidate_subject x join exam_candidate c on c.id = x.candidate_id where c.exam_id = ${id}`).map((r) => `${r.candidate_id}_${r.exam_subject_id}`));
    const hasOptional = grades.some((g) => Number(g.optional_count) > 0);
    const mk = new Map(marks.map((m) => [`${m.candidate_id}_${m.exam_subject_id}`, m]));
    const unpublished = cands.filter((c) => c.published_flag !== 'Y');
    const published = cands.filter((c) => c.published_flag === 'Y');
    const canEnter = (mine === 'ALL' || mine.size > 0) && exam.status_code !== 'CANCELLED';
    const byGrade = new Map<string, typeof cands>();
    for (const c of cands) { const k = String(c.current_grade_id ?? ''); if (!byGrade.has(k)) byGrade.set(k, [] as unknown as typeof cands); byGrade.get(k)!.push(c); }
    const sections = [...new Map(published.filter((c) => c.section_id).map((c) => [String(c.section_id), c.section_name as string])).entries()];
    const rollback = manage && published.length > 0;
    return (
      <div className="space-y-4">
        {canEnter && cands.length > 0 && (
          <div className="card flex flex-wrap items-center gap-3">
            <div className="flex-1"><b>Enter marks</b><div className="muted">{unpublished.length ? <>One grade and subject at a time{mine !== 'ALL' ? ' – the grades you examine' : ''}.{published.length > 0 && ` ${published.length} published result(s) are locked.`}</> : 'All results are published – marks are locked. Roll results back to change them.'}</div></div>
            {hasOptional && <Link href={`/exams/${id}/choices`} className="btn">Subject Choices</Link>}
            {unpublished.length ? <Link href={`/exams/${id}/marks`} className="btn btn-primary">Enter Marks</Link>
              : <span className="btn cursor-not-allowed opacity-50" aria-disabled="true" title="Results are published – roll back to change marks">Enter Marks</span>}
          </div>)}
        <form action={rollbackResults.bind(null, id)} className="space-y-4">
          <Back to={back} />
          {[...byGrade.entries()].map(([g, list]) => {
            const subs = subjects.filter((s) => s.grade_id === null || String(s.grade_id) === g);
            return (
              <div key={g} className="card overflow-x-auto">
                <h3 className="mb-2 font-semibold">{list[0].grade_name ?? 'Grade not set'} <span className="text-sm font-normal text-slate-500">({list.length})</span></h3>
                <table className="tbl"><thead><tr>{rollback && <th><CheckAll name="cand" /></th>}<th>Student</th><th>Section</th>{subs.map((s) => <th key={s.id}>{s.subject_name}<div className="font-normal normal-case">{s.optional_flag === 'Y' && 'optional · '}max {Number(s.max_marks)} / pass {Number(s.pass_marks)}</div></th>)}<th>Total</th><th>%</th>{exam.grading_scale_id && <th>Rating</th>}<th>Result</th><th>Published</th></tr></thead>
                  <tbody>{list.map((c) => (
                    <tr key={c.id}>
                      {rollback && <td><input type="checkbox" name="cand" value={c.id} disabled={c.published_flag !== 'Y'} aria-label={`Select ${c.full_name}`} /></td>}
                      <td>{c.full_name}<div className="text-xs text-gray-500">{c.assignment_number}</div></td><td className="text-xs">{c.section_name ?? '—'}</td>
                      {subs.map((s) => { const m = mk.get(`${c.id}_${s.id}`); if (s.optional_flag === 'Y' && !taken.has(`${c.id}_${s.id}`)) return <td key={s.id} className="text-xs text-slate-400">not taken</td>; return <td key={s.id} className={m?.pass_flag === 'N' ? 'font-semibold text-red-700' : ''}>{m?.absent_flag === 'Y' ? 'AB' : m?.marks ?? '—'}{m?.grade_rating && <span className="ml-1 text-xs text-sky-700">{m.grade_rating}</span>}</td>; })}
                      <td>{c.total_marks ?? '—'}</td><td>{c.percentage ?? '—'}</td>{exam.grading_scale_id && <td>{c.grade_rating ? <Badge color="purple">{c.grade_rating}</Badge> : '—'}</td>}
                      <td><Badge color={STATUS_COLOR[c.result_code]}>{L('EXAM_RESULT', c.result_code)}</Badge>{c.promoted_flag === 'Y' && <Badge color="purple">Promoted</Badge>}{c.reinstated_flag === 'Y' && <Badge color="amber">Same grade, next year</Badge>}</td>
                      <td>{c.published_flag === 'Y' ? <Badge color="green">Published</Badge> : <Badge color="gray">Not yet</Badge>}</td></tr>))}</tbody></table>
              </div>);
          })}
          {rollback && (
            <div className="card flex flex-wrap items-end gap-3 border-amber-300">
              <div className="min-w-60 flex-1"><h2 className="h2 mb-1">Roll Back Results</h2><p className="muted">Hides the result again and unlocks the marks{exam.outcome_code === 'PROMOTE' ? '; promoted students go back to their earlier grade and students moved to the new year in the same grade go back to the earlier year' : ''}. A single student can also be rolled back from their profile › Exams.</p></div>
              <label className="text-sm">Roll back for
                <select name="scope" defaultValue="SELECTED" className="input">
                  <option value="ALL">All {published.length} published student(s)</option>
                  <option value="SELECTED">The students ticked above</option>
                  {sections.length > 0 && <option value="SECTION">One section</option>}
                </select><ShowFor select="scope" /></label>
              {sections.length > 0 && <label data-show-for-scope="SECTION" className="text-sm">Section
                <select name="section_id" className="input">{sections.map(([sid, n]) => <option key={sid} value={sid}>{n}</option>)}</select></label>}
              <ConfirmButton className="btn btn-danger" message={`Roll back the chosen published results of ${exam.name}?${exam.outcome_code === 'PROMOTE' ? ' Promotions and moves to the new academic year made by this exam are reversed.' : ''}`}>Roll Back</ConfirmButton>
            </div>)}
        </form>
        {!cands.length && <div className="card"><Empty>No candidates yet.</Empty></div>}
        {manage && unpublished.length > 0 && (
          <form action={publishResults.bind(null, id)} className="card flex flex-wrap items-end gap-3">
            <Back to={back} />
            <div><h2 className="h2 mb-1">Publish Results</h2><p className="muted">{unpublished.length} result(s) not yet published. They become visible on the student profile and the parent/student portal, and their marks are locked.</p></div>
            {exam.outcome_code === 'PROMOTE' ? <>
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="promote" value="Y" defaultChecked /> Promote passed students ({grades.map((g) => `${g.name} → ${g.target_name ?? '?'}`).join(', ') || 'to their next grade'})</label>
              {exam.promotion_date
                ? <span className="text-sm">effective <b>{fmtDate(exam.promotion_date)}</b> into <b>{exam.promotion_ay_name}</b> <span className="text-xs text-slate-500">(set in Exam Setup › Targeted Outcome)</span></span>
                : <label className="text-sm">effective <input type="date" name="promotion_date" defaultValue={exam.exam_date > today ? exam.exam_date : today} className="input inline-block w-40" /></label>}
              {exam.promotion_ay_id && exam.exam_scope !== 'CLASS' && <label className="flex basis-full items-center gap-1 text-sm"><input type="checkbox" name="reinstate" value="Y" defaultChecked /> Move students who did not pass (failed / absent) to <b>{exam.promotion_ay_name}</b> in the same grade (Reinstate)</label>}
            </> : <span className="text-sm">Outcome: results are recorded only – no promotion.</span>}
            <ConfirmButton className="btn btn-primary" message="Publish results?">Publish</ConfirmButton>
          </form>
        )}
      </div>
    );
  }

  function Subjects() {
    return (
      <div className="card overflow-x-auto">
        <table className="tbl"><thead><tr><th>Grade</th><th>Subject</th><th>Type</th><th>Max</th><th>Pass</th><th>Made up of</th></tr></thead>
          <tbody>{subjects.map((s) => (
            <tr key={s.id}><td>{s.grade_id === null ? 'All grades' : grades.find((g) => String(g.grade_id) === String(s.grade_id))?.name}</td><td>{s.subject_name}</td>
              <td>{L('SUBJECT_TYPE', s.subject_type_code)}</td><td>{Number(s.max_marks)}</td><td>{Number(s.pass_marks)}</td>
              <td className="text-xs">{s.combined_flag === 'Y' ? s.parts.map((p) => `${p.name} ${s.weight_type === 'MARK' ? `${p.weight} marks` : `${p.weight}%`} (pass ${p.pass}/${p.max})`).join(' + ') : '—'}</td></tr>))}</tbody></table>
        {!subjects.length && <Empty />}
        {manage && !closed && <Link className="btn btn-sm mt-2" href={`/exams/${id}/setup?step=4`}>Change subjects (stop 4)</Link>}
      </div>
    );
  }
}
