import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { fmtDate, todayISO, ageOn } from '@/lib/util';
import { PageHeader, Flash, Badge, Empty, type SP } from '@/components/ui';
import { GuestForm } from '../GuestForm';

/** One guest participant: details and the competitions they took part in. */
export default async function Guest({ params, searchParams }: { params: Promise<{ gid: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_GUEST_PRV');
  const { gid } = await params;
  const [g] = await sql`select g.*, s.name school_name, extract(epoch from g.last_update_date)::bigint v, g.photo_data is not null has_photo from cmp_guest g left join cmp_school s on s.id = g.school_id where g.id = ${gid} and g.enterprise_id = ${u.enterpriseId}`;
  if (!g) notFound();
  const today = todayISO();
  const schools = await sql`select * from cmp_school where enterprise_id = ${u.enterpriseId} and (active_flag = 'Y' or id = ${g.school_id ?? 0}) order by name`;
  const history = await sql`select c.id, c.name, c.start_date, k.name category, e.status_code, e.final_position, e.skill_score
    from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id join cmp_category k on k.id = cc.category_id join cmp_competition c on c.id = cc.competition_id
    where e.guest_id = ${gid} and e.status_code <> 'WITHDRAWN' order by c.start_date desc`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={g.full_name} subtitle={<>{g.guest_number} · Guest · {g.school_name} · {g.date_of_birth ? `${ageOn(g.date_of_birth, today)} yrs` : ''}</>} actions={<Link href="/competitions/guests" className="btn">All guests</Link>} />
      <Flash sp={await searchParams} />
      <div className="mb-4 grid gap-4 md:grid-cols-[160px_1fr]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {g.has_photo ? <img src={`/api/guest-photo/${g.id}?v=${g.v}`} alt="" className="h-40 w-40 rounded-xl object-cover" /> : <div className="flex h-40 w-40 items-center justify-center rounded-xl bg-slate-100 text-3xl font-bold text-slate-400">{g.full_name.split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}</div>}
        <div className="card"><h2 className="h2 mb-2">Competitions</h2>
          {history.length ? <table className="tbl"><thead><tr><th>Competition</th><th>Date</th><th>Category</th><th>Result</th></tr></thead>
            <tbody>{history.map((h, i) => <tr key={i}><td><Link className="link" href={`/competitions/${h.id}`}>{h.name}</Link></td><td>{fmtDate(h.start_date)}</td><td>{h.category}</td>
              <td>{h.final_position ? <b>{['', '🥇 1st', '🥈 2nd', '🥉 3rd'][h.final_position] ?? `${h.final_position}th`}</b> : <Badge color={h.status_code === 'REGISTERED' ? 'green' : 'gray'}>{h.status_code === 'REGISTERED' ? 'Registered' : h.status_code}</Badge>}{h.skill_score !== null ? <span className="ml-2 text-xs text-slate-500">skill {Number(h.skill_score)}</span> : null}</td></tr>)}</tbody></table>
            : <Empty>Not entered in any competition yet.</Empty>}</div>
      </div>
      <GuestForm g={g} schools={schools} genders={(await lookupOptions('GENDER', today)).map((o) => ({ value: o.value, label: o.label }))} idTypes={(await lookupOptions('IDENTIFICATION_TYPE', today)).map((o) => ({ value: o.value, label: o.label }))} back={`/competitions/guests/${gid}`} />
    </div>
  );
}
