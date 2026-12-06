import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { assignmentFor, personDetail, managerOf } from '@/lib/people';
import { lk } from '@/lib/lookups';
import { fmtDate, fmtDateTime, todayISO, ageOn } from '@/lib/util';
import { loadBackground, yearsBetween, yearsLabel } from '@/lib/background';
import { itemsWithStaff } from '@/lib/itemRequests';
import { PageHeader, Badge, Empty, STATUS_COLOR } from '@/components/ui';
import { can } from '@/lib/auth';
import { openSeparation, periodLabel } from '@/lib/separation';
import { addDays } from '@/lib/util';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="text-sm">{children || '—'}</div></div>;
}
function Card({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return <section className={`card ${className}`}><h2 className="h2">{title}</h2>{children}</section>;
}

/** My Profile – everything recorded about the logged-in staff member, read-only. */
export default async function Me() {
  const u = await requirePriv('CD_MY_PROFILE_PRV');
  if (!u.personId) return <div className="card max-w-lg">Your login is not linked to a staff record. Ask an administrator to link it (Configuration › Users).</div>;
  const today = todayISO(), pid = String(u.personId);
  const [p, a, L] = [await personDetail(pid, today), await assignmentFor(pid, 'STAFF', today), await lk()];
  const mgr = await managerOf(pid, today).catch(() => null);
  const ids = await sql`select * from person_identifier where person_id = ${pid} order by primary_flag desc, id`;
  const contacts = await sql`select * from person_contact where person_id = ${pid} order by primary_flag desc, id`;
  const aors = await sql`select r.*, (select meaning from lookup_value where lookup_type = 'STAFF_AOR' and lookup_code = r.aor_type_code) name
    from area_of_responsibility r where r.person_id = ${pid} and r.person_category = 'STAFF' order by r.start_date desc`;
  const classes = await sql`select ci.*, (select name from class_f where id = ci.class_id order by effective_start_date desc limit 1) class_name,
      (select name from section_f where id = ci.section_id order by effective_start_date desc limit 1) section_name
    from class_incharge ci where person_id = ${pid} and ${today}::date between start_date and end_date`;
  const bg = await loadBackground(pid);
  const doc = (table: string, id: unknown, kind: string) => bg.docs.find((d) => d.ref_table === table && String(d.ref_id) === String(id) && d.doc_kind === kind);
  const DocLink = ({ table, id, kind, label }: { table: string; id: unknown; kind: string; label: string }) => { const d = doc(table, id, kind); return d ? <a className="link text-xs" href={`/api/person-document/${d.id}`} target="_blank">📎 {label}</a> : null; };
  const totalExp = bg.experience.reduce((t, r) => t + yearsBetween(r.from_date, r.to_date), 0);
  const items = await itemsWithStaff(pid);
  const att = await sql`select * from staff_attendance where person_id = ${pid} order by attendance_date desc limit 31`;
  const [ab] = await sql`select * from assignment where person_id = ${pid} and assignment_type = 'STAFF'`;
  const sep = await openSeparation(pid);
  const addr = [p?.address_line1, p?.address_line2, p?.city, p?.postal_code].filter(Boolean).join(', ');
  return (
    <div className="max-w-6xl">
      <PageHeader title={p?.full_name ?? u.displayName} subtitle={<>{a?.assignment_number} · {a?.job_name ?? 'Staff'} · {a?.bu_name}{a && <> · <Badge color={STATUS_COLOR[a.system_status_code]}>{a.status_name}</Badge></>}</>}
        actions={<>{can(u, 'CD_RESIGNATION_PRV', 'WRITE') && ab && <Link href="/me/resignation" className="btn">{sep ? 'My Resignation' : 'Resign'}</Link>}<Link href="/account" className="btn">Change password</Link></>} />
      {sep && <div className={`card mb-4 text-sm ${sep.status_code === 'PENDING' ? 'border-amber-300 bg-amber-50' : 'border-red-200 bg-red-50'}`} data-me-separation>
        {sep.status_code === 'PENDING' ? <>Your resignation is <b>waiting for approval</b> – last working date asked for {fmtDate(sep.last_working_date)}.</>
          : <>Your last working date is <b>{fmtDate(sep.last_working_date)}</b> ({sep.separation_type === 'RESIGNATION' ? 'resignation accepted' : 'termination'}); your record is inactive from {fmtDate(addDays(sep.last_working_date, 1))}.</>}</div>}
      <p className="muted -mt-2 mb-4">This is what the school has on record for you. To correct anything, please ask the office.</p>

      <div className="mb-4 grid gap-4 md:grid-cols-[16rem_1fr]">
        <div className="card text-center">
          {p?.has_photo ? <img src={`/api/photo/${pid}`} alt="" className="mx-auto mb-2 h-28 w-24 rounded object-cover" /> : null}
          <img src={`/api/qr/${pid}`} alt="My QR" className="mx-auto h-44 w-44" />
          <p className="muted mt-2">Show this QR at the branch to check in / out.</p>
        </div>
        <Card title="Personal Details">
          <div className="grid gap-3 sm:grid-cols-3" data-me="personal">
            <Info label="Full Name">{[L('TITLE', p?.title_code), p?.full_name].filter(Boolean).join(' ')}</Info>
            <Info label="Known As">{p?.known_as}</Info>
            <Info label="Date of Birth">{p?.date_of_birth ? `${fmtDate(p.date_of_birth)} (${ageOn(p.date_of_birth, today)} yrs)` : null}</Info>
            <Info label="Gender">{L('GENDER', p?.gender_code)}</Info>
            <Info label="Blood Group">{L('BLOOD_GROUP', p?.blood_group_code)}</Info>
            <Info label="Marital Status">{L('MARITAL_STATUS', p?.marital_status_code)}</Info>
            <Info label="Nationality">{L('NATIONALITY', p?.nationality_code)}</Info>
            <Info label="Religion">{L('RELIGION', p?.religion_code)}</Info>
            <Info label="Mother Tongue">{L('MOTHER_TONGUE', p?.mother_tongue_code)}</Info>
            <Info label="Mobile">{p?.phone}</Info>
            <Info label="Other Phone">{p?.alt_phone}</Info>
            <Info label="Email">{p?.email}</Info>
            <Info label="Address">{addr}</Info>
            <Info label="Emergency Contact">{[p?.emergency_contact_name, p?.emergency_contact_phone].filter(Boolean).join(' · ')}</Info>
            <Info label="Medical Notes">{p?.medical_notes}</Info>
          </div>
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title={`Assignment${a ? ` as of ${fmtDate(today)}` : ''}`}>
          {!a ? <Empty>No current assignment.</Empty> : (
            <div className="grid gap-3 sm:grid-cols-2" data-me="assignment">
              <Info label="Staff Number">{a.assignment_number}</Info>
              <Info label="Hire Date">{fmtDate(a.original_start_date)}</Info>
              <Info label="Legal Employer">{a.le_name}</Info>
              <Info label="Business Unit">{a.bu_name}</Info>
              <Info label="Branch">{a.branch_name}</Info>
              <Info label="Location">{a.location_name}</Info>
              <Info label="Department">{a.department_name}</Info>
              <Info label="Job">{a.job_name}</Info>
              <Info label="Position">{a.position_name}</Info>
              <Info label="Grade">{a.staff_grade_name}</Info>
              <Info label="Employment Type">{L('EMPLOYMENT_TYPE', a.employment_type_code)}</Info>
              <Info label="Manager">{mgr ? (mgr.full_name ? `${mgr.full_name}${mgr.assignment_number ? ` (${mgr.assignment_number})` : ''}` : mgr.position_name) : null}</Info>
              <Info label="Last Action">{a.action_name ? `${a.action_name} · ${fmtDate(a.effective_start_date)}` : null}</Info>
              <Info label="Status">{a.status_name}</Info>
              <Info label="Probation">{ab?.probation_period ? `${periodLabel(ab.probation_period, ab.probation_unit)}${ab.probation_end_date ? ` – ends ${fmtDate(ab.probation_end_date)}` : ''}` : ab?.probation_end_date ? `ends ${fmtDate(ab.probation_end_date)}` : null}</Info>
              <Info label="Notice Period">{periodLabel(ab?.notice_period, ab?.notice_unit)}</Info>
            </div>)}
        </Card>
        <div className="space-y-4">
          <Card title="Identification">
            {ids.length ? <ul className="space-y-1 text-sm">{ids.map((i) => <li key={i.id}><b>{L('IDENTIFICATION_TYPE', i.id_type_code)}</b> {i.id_number}{i.expiry_date && <span className="text-slate-500"> · valid till {fmtDate(i.expiry_date)}</span>}{i.primary_flag === 'Y' && <> <Badge color="blue">Primary</Badge></>}</li>)}</ul> : <Empty>None recorded.</Empty>}
          </Card>
          <Card title="Contacts">
            {contacts.length ? <ul className="space-y-1 text-sm">{contacts.map((c) => <li key={c.id}><b>{L('RELATIONSHIP', c.relationship_code) || c.relationship_code}</b>: {c.name}{c.phone && ` · ${c.phone}`}{c.email && ` · ${c.email}`}</li>)}</ul> : <Empty>None recorded.</Empty>}
          </Card>
          <Card title="Classes & Responsibilities">
            <div className="text-sm"><b>Class incharge:</b> {classes.length ? classes.map((c) => `${c.class_name}${c.section_name ? ` › ${c.section_name}` : ''}`).join(', ') : '—'}</div>
            <div className="mt-1 text-sm"><b>Responsibilities:</b> {aors.length ? aors.map((r) => `${r.name ?? r.aor_type_code} (${fmtDate(r.start_date)}${r.end_date < '4712-01-01' ? ` – ${fmtDate(r.end_date)}` : ' onwards'})`).join(', ') : '—'}</div>
          </Card>
        </div>
      </div>

      <Card title="Education" className="mb-4">
        <div className="overflow-x-auto" data-me="education">
          <table className="tbl"><thead><tr><th>Level</th><th>Course / Subject</th><th>School / College</th><th>Board / University</th><th>Year</th><th>% / Grade</th><th></th></tr></thead>
            <tbody>{bg.education.map((r) => <tr key={r.id}><td>{L('EDUCATION_LEVEL', r.level_code)}</td><td>{r.course}</td><td>{r.institution}</td><td>{r.board_university}</td><td>{r.year_of_passing}</td><td>{r.score}</td>
              <td><DocLink table="person_education" id={r.id} kind="CERTIFICATE" label="Certificate" /></td></tr>)}</tbody></table>
          {!bg.education.length && <Empty>No education recorded.</Empty>}
        </div>
      </Card>

      <Card title={`Work Experience${bg.experience.length ? ` – ${yearsLabel(totalExp)} in total` : ''}`} className="mb-4">
        <div className="overflow-x-auto" data-me="experience">
          <table className="tbl"><thead><tr><th>Company</th><th>Designation</th><th>Address</th><th>From</th><th>To</th><th>Experience</th><th></th></tr></thead>
            <tbody>{bg.experience.map((r) => <tr key={r.id}><td className="font-medium">{r.company_name}</td><td>{r.designation}</td><td className="text-sm">{r.address}</td><td>{fmtDate(r.from_date)}</td><td>{fmtDate(r.to_date)}</td>
              <td>{yearsLabel(yearsBetween(r.from_date, r.to_date))}</td>
              <td className="space-x-2 whitespace-nowrap"><DocLink table="person_experience" id={r.id} kind="EXPERIENCE_LETTER" label="Experience letter" /><DocLink table="person_experience" id={r.id} kind="OFFER_LETTER" label="Offer letter" /></td></tr>)}</tbody></table>
          {!bg.experience.length && <Empty>No earlier work experience recorded.</Empty>}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Items with me">
          {items.length ? <ul className="space-y-1 text-sm">{items.map((r) => <li key={r.id}><Link className="link" href={`/item-requests/${r.id}`}>{r.request_number}</Link> · {r.items} · due back {fmtDate(r.to_date)}</li>)}</ul> : <Empty>No items on pass.</Empty>}
        </Card>
        <Card title="My Attendance (last 31 entries)">
          <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Date</th><th>Status</th><th>In</th><th>Out</th></tr></thead>
            <tbody>{att.map((r) => <tr key={r.id}><td>{fmtDate(r.attendance_date)}</td><td><Badge color={STATUS_COLOR[r.status_code]}>{L('ATTENDANCE_STATUS', r.status_code)}</Badge></td><td className="text-xs">{fmtDateTime(r.check_in_time)}</td><td className="text-xs">{fmtDateTime(r.check_out_time)}</td></tr>)}</tbody></table>
            {!att.length && <Empty />}</div>
        </Card>
      </div>
    </div>
  );
}
