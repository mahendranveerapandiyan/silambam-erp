import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { fmtDate, todayISO, ageOn } from '@/lib/util';
import { guestsOf } from '@/lib/cmpGuests';
import { PageHeader, Flash, Back, Field, Badge, Empty, Tabs, type SP, s } from '@/components/ui';
import { GuestForm } from './GuestForm';
import { saveSchool } from './actions';

/** Competitions › Guest Participants: students of other schools, kept for every future competition (no student record or login). */
export default async function Guests({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_GUEST_PRV');
  const sp = await searchParams;
  const tab = s(sp.tab) ?? 'guests';
  const schools = await sql`select s.*, (select count(*) from cmp_guest g where g.school_id = s.id)::int guests from cmp_school s where s.enterprise_id = ${u.enterpriseId} order by s.active_flag desc, s.name`;
  const today = todayISO();
  let body: React.ReactNode;
  if (tab === 'schools') {
    const cur = schools.find((x) => String(x.id) === s(sp.edit));
    body = <>
      <div className="card mb-4"><table className="tbl"><thead><tr><th>School</th><th>Contact</th><th>Coach / master</th><th>Guests</th><th>Status</th><th /></tr></thead>
        <tbody>{schools.map((x) => <tr key={x.id}><td className="font-medium">{x.name}<div className="text-xs text-slate-500">{x.place}</div></td><td className="text-sm">{[x.contact_name, x.phone, x.email].filter(Boolean).join(' · ')}</td><td>{x.coach}</td>
          <td><Link className="link" href={`/competitions/guests?school=${x.id}`}>{x.guests}</Link></td><td>{x.active_flag === 'Y' ? <Badge color="green">Active</Badge> : <Badge color="gray">Inactive</Badge>}</td>
          <td><Link className="link" href={`/competitions/guests?tab=schools&edit=${x.id}`}>Edit</Link></td></tr>)}</tbody></table>
        {!schools.length && <Empty>No other schools yet.</Empty>}</div>
      <form action={saveSchool.bind(null, cur ? String(cur.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={cur ? String(cur.id) : 'new'} data-school-form>
        <Back to="/competitions/guests?tab=schools" /><h2 className="h2 sm:col-span-4">{cur ? `Edit ${cur.name}` : 'Add a school'}</h2>
        <Field label="School name *"><input name="name" required defaultValue={cur?.name} className="input" /></Field>
        <Field label="Place"><input name="place" defaultValue={cur?.place ?? ''} className="input" /></Field>
        <Field label="Contact person"><input name="contact_name" defaultValue={cur?.contact_name ?? ''} className="input" /></Field>
        <Field label="Phone"><input name="phone" defaultValue={cur?.phone ?? ''} className="input" /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={cur?.email ?? ''} className="input" /></Field>
        <Field label="Coach / master"><input name="coach" defaultValue={cur?.coach ?? ''} className="input" /></Field>
        <Field label="Status"><select name="active_flag" defaultValue={cur?.active_flag ?? 'Y'} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>
        <div className="self-end"><button className="btn btn-primary">Save school</button>{cur && <Link className="btn ml-2" href="/competitions/guests?tab=schools">New</Link>}</div>
      </form>
    </>;
  } else {
    const rows = await guestsOf(u.enterpriseId, { q: s(sp.q), school: s(sp.school) });
    const genders = (await lookupOptions('GENDER', today)).map((o) => ({ value: o.value, label: o.label }));
    const idTypes = (await lookupOptions('IDENTIFICATION_TYPE', today)).map((o) => ({ value: o.value, label: o.label }));
    body = <>
      <form className="mb-3 flex flex-wrap items-center gap-2 text-sm"><input name="q" defaultValue={s(sp.q) ?? ''} className="input !w-64" placeholder="Search name, GST no., identity no., phone…" />
        <select name="school" defaultValue={s(sp.school) ?? ''} className="input !w-auto"><option value="">All schools</option>{schools.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="btn">Search</button></form>
      <div className="card mb-4 overflow-x-auto"><table className="tbl"><thead><tr><th>Guest</th><th>School</th><th>Age / gender</th><th>Weight / height</th><th>Identity</th><th>Competitions</th></tr></thead>
        <tbody>{rows.map((g) => <tr key={g.id} data-guest={g.guest_number}>
          <td>{/* eslint-disable-next-line @next/next/no-img-element */}{g.has_photo && <img src={`/api/guest-photo/${g.id}?v=${g.v}`} alt="" className="mr-2 inline-block h-8 w-8 rounded-full object-cover align-middle" />}
            <Link className="link font-medium" href={`/competitions/guests/${g.id}`}>{g.full_name}</Link><div className="text-xs text-slate-500">{g.guest_number}{g.active_flag !== 'Y' ? ' · inactive' : ''}</div></td>
          <td className="text-sm">{g.school_name}{g.standard ? <div className="text-xs text-slate-500">{g.standard}</div> : null}</td>
          <td className="text-sm">{g.date_of_birth ? `${ageOn(g.date_of_birth, today)} yrs` : '—'} · {g.gender ?? '—'}<div className="text-xs text-slate-500">{fmtDate(g.date_of_birth)}</div></td>
          <td className="text-sm">{g.weight_kg ? `${Number(g.weight_kg)} kg` : '—'} / {g.height_cm ? `${Number(g.height_cm)} cm` : '—'}</td>
          <td className="text-sm">{g.id_number ? <>{g.id_type}<div className="font-mono text-xs">{g.id_number}</div></> : <span className="text-slate-400">—</span>}</td>
          <td>{g.entries}</td></tr>)}</tbody></table>
        {!rows.length && <Empty>{schools.length ? 'No guest participants found.' : 'Add the other schools first (Schools tab), then their students here.'}</Empty>}</div>
      {schools.length > 0 && <GuestForm g={null} schools={schools.filter((x) => x.active_flag === 'Y')} genders={genders} idTypes={idTypes} back="/competitions/guests" school={s(sp.school)} />}
    </>;
  }
  return (
    <div className="max-w-7xl">
      <PageHeader actions={<Link href="/competitions/guests/excel" className="btn">Excel upload</Link>} title="Guest Participants" subtitle="Students of other schools who take part in your competitions. Recorded once – with their identity number – and picked again for every future competition. No student record, fee page or login is created." />
      <Flash sp={sp} />
      <Tabs tabs={[['guests', 'Guests'], ['schools', `Schools (${schools.length})`]]} active={tab} base="/competitions/guests" />
      {body}
    </div>
  );
}
