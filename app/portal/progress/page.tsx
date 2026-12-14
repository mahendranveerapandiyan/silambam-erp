import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { cardData } from '@/lib/progress';
import { enterpriseInfo } from '@/lib/theme';
import { fmtDate } from '@/lib/util';
import { Empty, type SP, s } from '@/components/ui';
import { PrintButton } from '@/components/client';
import { ProgressCardView } from '@/components/ProgressCardView';

/** Portal › Progress cards: the published cards of my children (or mine). */
export default async function PortalProgress({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_PORTAL_PRV');
  const sp = await searchParams;
  const kids = [...(u.roles.includes('STUDENT') && u.personId ? [String(u.personId)] : []), ...(await sql`select person_id from user_student_access where user_id = ${u.id}`).map((r) => String(r.person_id))];
  const cards = kids.length ? await sql`select c.*, b.title, b.period_from, b.period_to, b.status_code, b.template_id, b.class_id, b.section_id, b.academic_year_id, b.exam_ids, b.enterprise_id,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f f where f.id = c.person_id order by effective_start_date desc limit 1) name
    from progress_card c join progress_card_batch b on b.id = c.batch_id where c.person_id in ${sql(kids)} and b.status_code = 'PUBLISHED' order by b.published_at desc` : [];
  const one = cards.find((c) => String(c.id) === s(sp.c));
  const ent = await enterpriseInfo(u.enterpriseId);
  if (one) return (
    <div>
      <div className="mb-3 flex gap-2 no-print"><Link href="/portal/progress" className="btn">Back</Link><PrintButton /></div>
      <ProgressCardView title={one.title} school={ent?.name} logo={ent?.logo_url} data={await cardData(one, one)} />
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between"><h1 className="text-xl font-bold">Progress Cards</h1><Link href="/portal" className="btn">Back</Link></div>
      <div className="card">
        {cards.length ? <ul className="divide-y divide-slate-100">{cards.map((c) => <li key={c.id} className="py-2"><Link className="link font-medium" href={`/portal/progress?c=${c.id}`}>{c.title}</Link> <span className="text-sm text-slate-500">· {c.name} · {fmtDate(c.period_from)} – {fmtDate(c.period_to)}</span></li>)}</ul>
          : <Empty>No progress cards published yet.</Empty>}
      </div>
    </div>
  );
}
