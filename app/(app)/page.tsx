import { Icon } from '@/components/icons';
import { monthLabel } from '@/lib/period';
import { itemsWithStaff } from '@/lib/itemRequests';
import { monthEndISO } from '@/lib/util';
import { EVENTS_ENABLED } from '@/lib/features';
import { enterpriseControls, FEES_OFF_NOTE } from '@/lib/controls';
import Link from 'next/link';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { myClasses, studentScopeSql } from '@/lib/scope';
import { academicYearOn } from '@/lib/people';
import { lk } from '@/lib/lookups';
import { fmtDate, money, todayISO, addDays } from '@/lib/util';
import { PageHeader, Stat, Badge, Empty } from '@/components/ui';
import { GroupedBars, Donut, AreaTrend, MiniCalendar, HBars } from '@/components/charts';
import { eventsFor, examsFor, viewerScope } from '@/lib/calendar';
import { addMonths } from '@/lib/util';

export default async function Dashboard() {
  const u = await requirePriv('CD_DASHBOARD_PRV');
  const ctl = await enterpriseControls(u);
  const today = todayISO();
  const E = u.enterpriseId;
  const L = await lk();
  const ay = await academicYearOn(E, today);
  const scope = studentScopeSql(u, today);
  const [stu] = await sql`select count(*)::int n from assignment a
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${E} and a.assignment_type = 'STUDENT' and st.system_status_code = 'ACTIVE' ${scope}`;
  const [att] = await sql`select count(*)::int marked, count(*) filter (where sa.status_code in ('P','L'))::int present from student_attendance sa
    join assignment_f af on af.id = sa.assignment_id and ${today}::date between af.effective_start_date and af.effective_end_date
    where sa.attendance_date = ${today} ${scope}`;
  const mStart = `${today.slice(0, 7)}-01`, mEnd = monthEndISO(today);
  const [fees] = await sql`select coalesce(sum(d.balance_amount) filter (where d.due_date <= ${mEnd}),0) pending,
      coalesce(sum(d.balance_amount) filter (where d.due_date between ${mStart} and ${mEnd}),0) this_month,
      coalesce(sum(d.balance_amount) filter (where d.due_date < ${mStart}),0) earlier,
      count(distinct d.person_id) filter (where d.balance_amount > 0 and d.due_date between ${mStart} and ${mEnd})::int month_students,
      count(distinct d.person_id) filter (where d.balance_amount > 0 and d.due_date < ${mStart})::int earlier_students
    from fee_demand_v d join assignment a on a.person_id = d.person_id and a.assignment_type = 'STUDENT'
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    where d.enterprise_id = ${E} and d.cancelled_flag = 'N' ${scope}`;
  const [coll] = await sql`select coalesce(sum(p.amount),0) a from fee_payment p where p.enterprise_id = ${E} and p.status_code = 'ACTIVE'
    and to_char(p.payment_date, 'YYYY-MM') = ${today.slice(0, 7)} ${can(u, 'CD_ALL_STUDENTS_DATA_PRV') ? sql`` : sql`and p.collected_by = ${u.username}`}`;
  const [staff] = await sql`select count(*)::int n, (select count(*)::int from staff_attendance where attendance_date = ${today} and status_code in ('P','L')) present from assignment a
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${E} and a.assignment_type = 'STAFF' and st.system_status_code = 'ACTIVE'`;
  // active students per grade (grade order), plus those without a grade
  const byGrade = await sql`select af.student_grade_id gid,
      (select g.name from student_grade_f g where g.id = af.student_grade_id order by (${today}::date between g.effective_start_date and g.effective_end_date) desc, g.effective_start_date desc limit 1) name,
      (select g.sequence_no from student_grade_f g where g.id = af.student_grade_id order by g.effective_start_date desc limit 1) seq, count(*)::int n
    from assignment a
    join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${E} and a.assignment_type = 'STUDENT' and st.system_status_code = 'ACTIVE' ${scope}
    group by af.student_grade_id order by seq nulls last, name`;
  const gradeBars = byGrade.map((r) => ({ key: r.gid ? String(r.gid) : '', label: r.name ?? 'No grade set', value: r.n }));
  const myItems = u.personId ? await itemsWithStaff(u.personId) : [];
  const [pendEx] = await sql`select count(*)::int n from approval_task t join approval_request r on r.id = t.request_id where t.approver_user_id = ${u.id} and t.status_code = 'PENDING' and r.status_code = 'PENDING'`;
  const [lowStock] = await sql`select count(*)::int n from (select i.id, t.business_unit_id, sum(t.quantity) q, i.reorder_level from item i join stock_txn t on t.item_id = i.id
    where i.enterprise_id = ${E} and i.active_flag = 'Y' group by 1, 2, 4 having sum(t.quantity) <= i.reorder_level) x`;
  // holidays, events and exams from the calendar (what this user may see)
  const vscope = await viewerScope(u);
  const upcoming = [...(await eventsFor(u, today, addDays(today, 60), { scope: vscope })), ...(await examsFor(u, today, addDays(today, 60), { scope: vscope }))]
    .sort((x, y) => (x.start_date < y.start_date ? -1 : x.start_date > y.start_date ? 1 : 0)).slice(0, 8);
  const events = !EVENTS_ENABLED ? [] : await sql`select id, name, start_date, event_type_code from event where enterprise_id = ${E} and end_date >= ${today} and status_code in ('PLANNED','OPEN') order by start_date limit 5`;
  const classes = await myClasses(u, today);
  const classAtt = classes.length > 0 && classes.length <= 20 ? await sql`select class_id, section_id, count(*)::int marked from student_attendance where attendance_date = ${today} group by 1, 2` : [];
  const markedMap = new Map(classAtt.map((r) => [`${r.class_id}:${r.section_id}`, r.marked]));

  // ---- charts -------------------------------------------------------------
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const firstMonth = ay ? ay.start_date.slice(0, 7) + '-01' : addMonths(today.slice(0, 7) + '-01', -5);
  const months = Array.from({ length: ay ? 12 : 6 }, (_, i) => addMonths(firstMonth, i).slice(0, 7));
  const studentFilter = sql`exists (select 1 from assignment a join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = x.person_id and a.assignment_type = 'STUDENT' ${scope})`;
  const paid = await sql`select to_char(payment_date, 'YYYY-MM') m, sum(amount)::float v from fee_payment x
    where enterprise_id = ${E} and status_code = 'ACTIVE' and to_char(payment_date, 'YYYY-MM') in ${sql(months)} and ${studentFilter} group by 1`;
  const due = await sql`select to_char(due_date, 'YYYY-MM') m, sum(amount)::float v from fee_demand x
    where enterprise_id = ${E} and cancelled_flag = 'N' and to_char(due_date, 'YYYY-MM') in ${sql(months)} and ${studentFilter} group by 1`;
  const feeBars = months.map((m) => ({ label: MON[+m.slice(5) - 1], a: paid.find((r) => r.m === m)?.v ?? 0, b: due.find((r) => r.m === m)?.v ?? 0 }));
  const trendFrom = addDays(today, -29);
  const trend = await sql`select sa.attendance_date d, (count(*) filter (where lv.tag = 'PRESENT') + 0.5 * count(*) filter (where lv.tag = 'HALF'))::float p,
      count(*) filter (where lv.tag is distinct from 'EXCLUDE')::int n
    from student_attendance sa join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = sa.status_code
    join assignment_f af on af.id = sa.assignment_id and ${today}::date between af.effective_start_date and af.effective_end_date
    where sa.attendance_date between ${trendFrom} and ${today} ${scope} group by 1`;
  const trendPts = Array.from({ length: 30 }, (_, i) => { const d = addDays(trendFrom, i); const r = trend.find((x) => x.d === d);
    return { label: fmtDate(d), value: r && r.n ? (r.p / r.n) * 100 : null }; });
  const month = today.slice(0, 7);
  const monthEnd = addDays(addMonths(month + '-01', 1), -1);
  const marks: Record<string, string[]> = {};
  const monthItems = [...(await eventsFor(u, month + '-01', monthEnd, { scope: vscope })), ...(await examsFor(u, month + '-01', monthEnd, { scope: vscope }))];
  for (const r of monthItems)
    for (let d = r.start_date as string; d <= r.end_date; d = addDays(d, 1)) if (d.startsWith(month)) (marks[d] ??= []).push(`${r.exam_id ? 'Exam' : r.type_tag === 'HOLIDAY' ? 'Holiday' : r.type_name ?? 'Event'}: ${r.title}`);
  const attPct = att.marked ? (att.present / att.marked) * 100 : null;

  return (
    <div className="max-w-7xl">
      <PageHeader title="Dashboard" subtitle={<>Welcome back, {u.displayName} · {fmtDate(today)} · {ay ? ay.name : <span className="text-red-700">No academic year covers today – define one</span>}</>} />
      <div className="mb-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <Stat dark icon="students" label={can(u, 'CD_ALL_STUDENTS_DATA_PRV') ? 'Active Students' : 'My Students'} value={stu.n} href="/students" />
        <Stat icon="attendance" label="Attendance Today" value={att.marked ? `${Math.round((att.present / att.marked) * 100)}%` : '—'} sub={`${att.present} present of ${att.marked} marked`} href="/attendance/students" />
        {/* outstanding up to this month (future installments are not counted); each part opens its students */}
        <div className="card h-full" data-pending-fees>
          <div className="flex items-start justify-between gap-2">
            <Link href={`/fees?month=${today.slice(0, 7)}&show=pending`} className="text-sm font-medium text-slate-500 hover:underline">Pending Fees</Link>
            <span className="rounded-full bg-sky-50 p-1.5 text-[var(--accent-color)]"><Icon name="wallet" className="h-4 w-4" /></span>
          </div>
          <Link href={`/fees?month=${today.slice(0, 7)}&show=pending`} className={`mt-3 block text-3xl font-semibold tracking-tight ${Number(fees.pending) > 0 ? 'text-red-700' : ''}`}>{money(fees.pending)}</Link>
          <div className="mt-2 space-y-0.5 text-sm">
            <Link href={`/fees?month=${today.slice(0, 7)}&show=month`} className="flex justify-between gap-2 rounded px-1 hover:bg-slate-50"><span className="text-slate-500">{monthLabel(today.slice(0, 7))}</span><b className={Number(fees.this_month) > 0 ? 'text-red-700' : 'text-slate-900'}>{money(fees.this_month)}</b></Link>
            <Link href={`/fees?month=${today.slice(0, 7)}&show=earlier`} className="flex justify-between gap-2 rounded px-1 hover:bg-slate-50"><span className="text-slate-500">Previous months</span><b className="text-slate-900">{money(fees.earlier)}</b></Link>
          </div>
        </div>
        <Stat icon="rupee" label={can(u, 'CD_ALL_STUDENTS_DATA_PRV') ? 'Collected This Month' : 'Collected by Me This Month'} value={money(coll.a)} href="/fees/summary" />
        {<>
          {can(u, 'CD_STAFF_ATTENDANCE_PRV') && <Stat icon="staff" label="Active Staff" value={staff.n} sub={`${staff.present} checked in today`} href="/attendance/staff" />}
          {can(u, 'CD_MY_APPROVALS_PRV') && <Stat icon="alert" label="My Approvals" value={pendEx.n} sub="waiting for you" href="/approvals" />}
          {can(u, 'CD_INVENTORY_ITEM_PRV') && <Stat icon="box" label="Low Stock Items" value={lowStock.n} sub="at or below reorder level" href="/inventory" />}
        </>}
      </div>
      {myItems.length > 0 && (
        <div className="card mb-6 border-purple-300 bg-purple-50" data-items-with-me>
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Items with me</h2><Link href="/item-requests" className="btn btn-sm">My item requests</Link></div>
          <ul className="space-y-1 text-sm">{myItems.map((r) => {
            const late = r.to_date < today;
            return <li key={r.id}><Link className="link font-medium" href={`/item-requests/${r.id}`}>{r.request_number}</Link> · {r.items} · surrender by <b className={late ? 'text-red-700' : ''}>{fmtDate(r.to_date)}</b>{late && <> <Badge color="red">overdue</Badge></>}</li>;
          })}</ul>
        </div>
      )}
      <div className="mb-6 grid gap-5 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="h2 mb-0">Fees by Month{ay ? ` · ${ay.name}` : ''}</h2>
            {ctl.feesOff ? <span className="btn btn-sm cursor-not-allowed opacity-50" aria-disabled="true" title={FEES_OFF_NOTE}>Fee summary</span> : <Link href="/fees/summary" className="btn btn-sm">Fee summary</Link>}
          </div>
          <GroupedBars data={feeBars} aLabel="Collected" bLabel="Due" fmt={(n) => money(n)} />
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-slate-500">Table view</summary>
            <table className="tbl mt-2"><thead><tr><th>Month</th><th className="text-right">Collected</th><th className="text-right">Due</th></tr></thead>
              <tbody>{feeBars.map((r) => <tr key={r.label}><td>{r.label}</td><td className="text-right">{money(r.a)}</td><td className="text-right">{money(r.b)}</td></tr>)}</tbody></table></details>
        </div>
        <div className="card flex flex-col">
          <h2 className="h2">Attendance Today</h2>
          <Donut pct={attPct} caption={<div className="mt-2 text-sm text-slate-500">{att.present} present of {att.marked} marked</div>} />
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between border-b border-slate-100 pb-2"><span className="flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#0284c7]" />Present / late</span><b>{att.present}</b></div>
            <div className="flex justify-between border-b border-slate-100 pb-2"><span className="flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#1e293b]" />Absent / leave</span><b>{att.marked - att.present}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">Not yet marked</span><b>{Math.max(0, stu.n - att.marked)}</b></div>
          </div>
          <Link href="/attendance/students" className="btn btn-primary mt-auto self-center">Mark attendance</Link>
        </div>
        <div className="card xl:col-span-2">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Attendance – last 30 days</h2><span className="text-xs text-slate-500">% present per day · hover for values</span></div>
          <AreaTrend points={trendPts} />
          <div className="mt-1 flex justify-between text-[10px] uppercase text-slate-400"><span>{fmtDate(trendFrom)}</span><span>{fmtDate(today)}</span></div>
        </div>
        <div className="card">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">{new Date(today + 'T00:00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' })}</h2>
            {can(u, 'CD_CALENDAR_PRV') && <Link href="/calendar" className="btn btn-sm">Calendar</Link>}</div>
          <MiniCalendar month={month} today={today} marks={marks} />
        </div>
      </div>
      <div className="card mb-6" data-students-by-grade>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="h2 mb-0">{can(u, 'CD_ALL_STUDENTS_DATA_PRV') ? 'Active students by grade' : 'My students by grade'}</h2>
          <span className="text-sm text-slate-500"><b className="text-slate-900">{stu.n}</b> active · {gradeBars.filter((g) => g.key).length} grade(s) · click a grade to list its students</span>
        </div>
        {gradeBars.length ? <HBars data={gradeBars} total={stu.n} unit=" students" hrefOf={(k) => (k ? `/students?grade=${k}` : '/students')} /> : <Empty>No active students.</Empty>}
        {gradeBars.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-slate-500">Table view</summary>
          <table className="tbl mt-2"><thead><tr><th>Grade</th><th className="text-right">Students</th><th className="text-right">Share</th></tr></thead>
            <tbody>{gradeBars.map((g) => <tr key={g.key || 'none'}><td>{g.label}</td><td className="text-right">{g.value}</td><td className="text-right">{stu.n ? Math.round((g.value / stu.n) * 1000) / 10 : 0}%</td></tr>)}</tbody></table></details>}
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="card">
          <h2 className="h2">{can(u, 'CD_ALL_STUDENTS_DATA_PRV') ? 'Classes' : 'My Classes'} – today&apos;s attendance</h2>
          {classes.length > 20 ? <p className="muted">{classes.length} classes. <Link className="link" href="/attendance/students">Open attendance</Link></p> : classes.map((c) => {
            const k = `${c.class_id}:${c.section_id}`;
            return (
              <div key={k} className="flex items-center justify-between border-b border-black/5 py-1.5 text-sm">
                <span>{c.label}</span>
                {markedMap.get(k) ? <Badge color="green">{markedMap.get(k)} marked</Badge> : <Link className="btn btn-sm" href={`/attendance/students?cls=${k}`}>Mark</Link>}
              </div>);
          })}
          {!classes.length && <Empty>No classes assigned.</Empty>}
        </div>
        <div className="card" data-upcoming>
          <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Upcoming – exams, holidays &amp; events</h2>{can(u, 'CD_CALENDAR_PRV') && <Link href="/calendar" className="text-sm link">All</Link>}</div>
          {upcoming.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-2 border-b border-black/5 py-1.5 text-sm">
              <Link className="link truncate" href={e.link ?? `/calendar?m=${String(e.start_date).slice(0, 7)}&e=${e.id}`}>{e.title}</Link>
              <span className="flex shrink-0 items-center gap-2"><Badge color={e.exam_id ? 'purple' : e.type_tag === 'HOLIDAY' ? 'red' : 'blue'}>{e.exam_id ? 'Exam' : e.type_tag === 'HOLIDAY' ? 'Holiday' : e.type_name ?? 'Event'}</Badge>{fmtDate(e.start_date)}{e.end_date !== e.start_date && ` – ${fmtDate(e.end_date)}`}</span>
            </div>))}
          {!upcoming.length && <Empty>Nothing in the next 60 days.</Empty>}
        </div>
        {EVENTS_ENABLED && (<div className="card">
          <h2 className="h2">Upcoming Events</h2>
          {events.map((e) => <div key={e.id} className="flex justify-between border-b border-black/5 py-1.5 text-sm"><Link className="link" href={`/events/${e.id}`}>{e.name}</Link><span>{L('EVENT_TYPE', e.event_type_code)} · {fmtDate(e.start_date)}</span></div>)}
          {!events.length && <Empty />}
        </div>)}
      </div>
    </div>
  );
}
