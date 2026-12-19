import { EVENTS_ENABLED } from '@/lib/features';
import Link from 'next/link';
import { PushToggle } from '@/components/PushToggle';
import { visibility } from '@/lib/examRelease';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { assignmentFor, personDetail } from '@/lib/people';
import { lk } from '@/lib/lookups';
import { paymentQrsFor, totals } from '@/lib/fees';
import { fmtDate, fmtDateTime, money, todayISO, monthEndISO } from '@/lib/util';
import { Badge, Empty, Flash, STATUS_COLOR, type SP, s } from '@/components/ui';
import { eventsFor } from '@/lib/calendar';
import { whenText, eventColor } from '@/components/CalendarView';
import { addDays } from '@/lib/util';

export default async function Portal({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_PORTAL_PRV');
  const sp = await searchParams;
  const today = todayISO();
  const ids = [
    ...(u.roles.includes('STUDENT') && u.personId ? [String(u.personId)] : []),
    ...(await sql`select person_id from user_student_access where user_id = ${u.id}`).map((r) => String(r.person_id)),
  ];
  const kids = [];
  for (const id of [...new Set(ids)]) kids.push({ id, p: await personDetail(id, today) });
  if (!kids.length) return <div className="card">No students are linked to this login yet. Please contact the school office.</div>;
  const sel = kids.find((k) => k.id === s(sp.s)) ?? kids[0];
  const id = sel.id;
  const [a, L] = [await assignmentFor(id, 'STUDENT', today), await lk()];
  const month = today.slice(0, 7);
  const att = await sql`select sa.*, lv.tag from student_attendance sa left join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = sa.status_code
    where person_id = ${id} and attendance_date >= ${a?.academic_year_id ? sql`(select start_date from academic_year where id = ${a.academic_year_id})` : sql`${today}::date - 365`} order by attendance_date desc`;
  const thisMonth = att.filter((r) => r.attendance_date.startsWith(month));
  const pct = (rows: any[]) => { const t = rows.filter((r) => r.tag !== 'EXCLUDE').length; return t ? Math.round((rows.filter((r) => r.tag === 'PRESENT').length + rows.filter((r) => r.tag === 'HALF').length / 2) / t * 100) : null; };
  // competition fees are left out when the competition hides them from students / parents
  const hidden = sql`(source_type = 'COMPETITION' and source_id in (select id from cmp_competition where fee_portal_flag = 'N'))`;
  const demands = await sql`select * from fee_demand_v where person_id = ${id} and cancelled_flag = 'N' and not ${hidden} order by due_date`;
  const t = totals(demands);
  const overdue = demands.filter((d) => Number(d.balance_amount) > 0 && d.due_date <= monthEndISO(today)).reduce((x, d) => x + Number(d.balance_amount), 0);
  const payments = await sql`select * from fee_payment p where person_id = ${id} and status_code = 'ACTIVE'
    and not (exists (select 1 from fee_allocation fa where fa.payment_id = p.id) and not exists (select 1 from fee_allocation fa join fee_demand d on d.id = fa.demand_id where fa.payment_id = p.id and not ${hidden}))
    order by payment_date desc limit 20`;
  const qrs = await paymentQrsFor(id, today);
  const exams = await sql`select c.*, e.name, e.exam_date, e.exam_type_code, e.status_code exam_status from exam_candidate c join exam e on e.id = c.exam_id where c.person_id = ${id} order by e.exam_date desc`;
  const vis = await visibility(exams.map((e) => String(e.id))); // results / marksheets released to students & parents
  const upcoming = (await eventsFor(u, today, addDays(today, 45))).slice(0, 6);
  const events = await sql`select ep.*, e.name, e.start_date, e.venue, e.event_type_code from event_participant ep join event e on e.id = ep.event_id where ep.person_id = ${id} order by e.start_date desc`;

  return (
    <div className="space-y-4">
      <Flash sp={sp} />
      <PushToggle compact />
      {kids.length > 1 && <div className="flex flex-wrap gap-2">{kids.map((k) => <Link key={k.id} href={`/portal?s=${k.id}`} className={`btn ${k.id === id ? 'btn-primary' : ''}`}>{k.p?.full_name}</Link>)}</div>}
      <div className="card flex flex-wrap items-center gap-4">
        {sel.p?.has_photo ? <img src={`/api/photo/${id}`} alt="" className="h-24 w-20 rounded object-cover" /> : <div className="h-24 w-20 rounded bg-black/10" />}
        <div className="flex-1">
          <h1 className="text-xl font-bold">{sel.p?.full_name}</h1>
          <div className="text-sm">{a?.assignment_number} · {a?.bu_name} · {a?.class_name} {a?.section_name && `› ${a.section_name}`}</div>
          <div className="text-sm">Grade: <b>{a?.grade_name ?? '—'}</b> · Fee plan: {L('FEE_FREQUENCY', a?.fee_frequency_code)} · {a?.status_name && <Badge color={STATUS_COLOR[a.system_status_code]}>{a.status_name}</Badge>}</div>
        </div>
        <img src={`/api/qr/${id}`} alt="Attendance QR" className="h-24 w-24" title="Attendance QR" />
      </div>
      <div className="card" data-portal-upcoming>
        <div className="mb-2 flex items-center justify-between"><h2 className="h2 mb-0">Holidays &amp; Events</h2><span className="flex gap-2"><Link href="/portal/progress" className="btn btn-sm">Progress cards</Link><Link href="/portal/calendar" className="btn btn-sm">Open calendar</Link></span></div>
        {upcoming.length ? <ul className="space-y-1 text-sm">{upcoming.map((e) => <li key={e.id}><Link href={`/portal/calendar?m=${String(e.start_date).slice(0, 7)}&e=${e.id}`} className="flex flex-wrap items-center gap-2">
          <span className={`rounded border px-1.5 text-xs ${eventColor(e)}`}>{e.type_tag === 'HOLIDAY' ? 'Holiday' : e.type_name}</span><b>{e.title}</b><span className="text-slate-500">{whenText(e)}</span></Link></li>)}</ul>
          : <p className="muted">Nothing coming up in the next 45 days.</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Attendance this month</div><div className="text-xl font-bold">{pct(thisMonth) ?? '—'}{pct(thisMonth) !== null && '%'}</div><div className="muted">{thisMonth.length} day(s) recorded</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Attendance this year</div><div className="text-xl font-bold">{pct(att) ?? '—'}{pct(att) !== null && '%'}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Fees Pending</div><div className={`text-xl font-bold ${overdue > 0 ? 'text-red-700' : ''}`}>{money(t.balance)}</div><div className="muted">{money(overdue)} overdue till this month · rest upcoming</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Fees Paid</div><div className="text-xl font-bold text-green-700">{money(t.paid)}</div><div className="muted">{money(t.exempted)} exception</div></div>
      </div>
      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="card overflow-x-auto">
          <h2 className="h2">Fees</h2>
          <table className="tbl"><thead><tr><th>Due</th><th>Fee</th><th>Period</th><th className="text-right">Amount</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
            <tbody>{demands.map((d) => <tr key={d.id} className={Number(d.balance_amount) > 0 && d.due_date < today ? "bg-red-50" : ""}><td className="whitespace-nowrap">{fmtDate(d.due_date)}</td><td>{d.description}</td><td>{d.period_label}</td><td className="text-right">{money(d.amount)}</td><td className="text-right">{money(d.balance_amount)}</td><td><Badge color={STATUS_COLOR[d.payment_status]}>{L('FEE_PAYMENT_STATUS', d.payment_status)}</Badge></td></tr>)}</tbody></table>
          {!demands.length && <Empty />}
          {payments.length > 0 && <><h3 className="mb-1 mt-4 text-sm font-semibold">Payments <span className="font-normal text-slate-500">– tap a receipt number to view or print it</span></h3>
            <table className="tbl"><tbody>{payments.map((p) => <tr key={p.id}><td>{fmtDate(p.payment_date)}</td><td><Link className="link" href={`/portal/receipt/${p.id}`}>{p.receipt_number}</Link></td><td>{L('PAYMENT_MODE', p.payment_mode_code)}</td><td className="text-right">{money(p.amount)}</td></tr>)}</tbody></table></>}
        </div>
        <div className="card text-center">
          <h2 className="h2">Pay by UPI</h2>
          {qrs.map((q) => <div key={q.id} className="mb-3"><img src={`/api/payment-qr/${q.id}`} alt="" className="mx-auto max-h-52" /><div className="text-sm font-semibold">{q.label}</div><div className="font-mono text-xs">{q.upi_id}</div></div>)}
          {!qrs.length && <p className="muted">Please pay at the branch.</p>}
          <p className="mt-2 text-xs text-gray-500">After paying, share the UTR/reference with the class incharge so the payment can be recorded.</p>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card"><h2 className="h2">Exams</h2>
          <table className="tbl"><tbody>{exams.map((e) => <tr key={e.id}><td>{fmtDate(e.exam_date)}</td><td>{e.name}<div className="text-xs">{L('EXAM_TYPE', e.exam_type_code)}</div></td>
            <td>{(() => {
              const v = vis.get(String(e.id));
              if (e.published_flag === 'Y' && v?.result.visible) return <><Badge color={STATUS_COLOR[e.result_code]}>{L('EXAM_RESULT', e.result_code)}</Badge> {e.percentage !== null && `${e.percentage}%`} {e.grade_rating && <Badge color="blue">{e.grade_rating}</Badge>}
                {v.marksheet.visible && <div className="mt-1"><a href={`/print/my-marksheet/${e.id}`} target="_blank" className="link text-sm" data-my-marksheet>View / print marksheet</a></div>}</>;
              if (e.published_flag === 'Y') return <Badge>{v?.result.from ? `Result on ${fmtDateTime(v.result.from)}` : 'Result awaited'}</Badge>;
              return <Badge>Scheduled</Badge>;
            })()}</td></tr>)}</tbody></table>
          {!exams.length && <Empty />}</div>
        {EVENTS_ENABLED && (<div className="card"><h2 className="h2">Events</h2>
          <table className="tbl"><tbody>{events.map((e) => <tr key={e.id}><td>{fmtDate(e.start_date)}</td><td>{e.name}<div className="text-xs">{e.venue}</div></td><td>{e.achievement}</td></tr>)}</tbody></table>
          {!events.length && <Empty />}</div>)}
      </div>
      <div className="card"><h2 className="h2">Recent Attendance</h2>
        <div className="flex flex-wrap gap-1">{att.slice(0, 40).map((r) => <span key={r.id} title={`${fmtDate(r.attendance_date)} – ${L('ATTENDANCE_STATUS', r.status_code)}`}><Badge color={STATUS_COLOR[r.status_code]}>{r.attendance_date.slice(8)}/{r.attendance_date.slice(5, 7)} {r.status_code}</Badge></span>)}</div>
        {!att.length && <Empty />}</div>
    </div>
  );
}
