import Link from 'next/link';
import { arenaOnlyCompetitions } from '@/lib/cmpCompetition';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate } from '@/lib/util';
import { ensureSeeds } from '@/lib/competitions';
import { PageHeader, Flash, Badge, Empty, type SP } from '@/components/ui';

const COLOR: Record<string, string> = { DRAFT: 'gray', PUBLISHED: 'green', IN_PROGRESS: 'blue', COMPLETED: 'purple', CANCELLED: 'red' };

export default async function Competitions({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_ENTRY_PRV', 'CD_COMPETITION_SCORE_PRV']);
  await ensureSeeds(u.enterpriseId);
  const organiser = can(u, 'CD_COMPETITION_PRV', 'WRITE');
  const only = await arenaOnlyCompetitions(u); // arena staff without competition privileges: their competitions only
  const rows0 = await sql`select c.*, s.name sport_name, l.name level_name,
      (select count(*) from cmp_comp_category cc where cc.competition_id = c.id)::int cats,
      (select count(*) from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = c.id and e.status_code <> 'WITHDRAWN')::int entries
    from cmp_competition c join cmp_sport s on s.id = c.sport_id left join cmp_level l on l.id = c.level_id
    where c.enterprise_id = ${u.enterpriseId} ${organiser ? sql`` : sql`and c.status_code <> 'DRAFT'`} order by c.start_date desc`;
  const rows = only ? rows0.filter((r) => only.has(String(r.id))) : rows0;
  return (
    <div className="max-w-7xl">
      <PageHeader title="Competitions" subtitle="Tournaments and meets: register students by category, then run the competition day – fixtures, scoring and results." actions={organiser && <Link href="/competitions/new" className="btn btn-primary">Create competition</Link>} />
      <Flash sp={await searchParams} />
      <div className="card">
        <table className="tbl"><thead><tr><th>Competition</th><th>Sport / level</th><th>Date</th><th>Registration</th><th>Categories</th><th>Entries</th><th>Status</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} data-comp={c.code}><td><Link className="link font-medium" href={c.status_code === 'DRAFT' ? `/competitions/${c.id}/setup` : `/competitions/${c.id}`}>{c.name}</Link><div className="text-xs text-slate-500">{c.code} · {c.competition_type === 'TEAM' ? 'Team' : 'Individual'}</div></td>
              <td>{c.sport_name}<div className="text-xs text-slate-500">{c.level_name}</div></td><td>{fmtDate(c.start_date)}{c.end_date !== c.start_date ? ` – ${fmtDate(c.end_date)}` : ''}</td>
              <td className="text-sm">{c.registration_open ? `${fmtDate(c.registration_open)} – ${fmtDate(c.registration_close)}` : '—'}</td><td>{c.cats}</td><td>{c.entries}</td>
              <td><Badge color={COLOR[c.status_code]}>{c.status_code.replace('_', ' ')}</Badge></td></tr>))}</tbody></table>
        {!rows.length && <Empty>No competitions yet.</Empty>}
      </div>
    </div>
  );
}
