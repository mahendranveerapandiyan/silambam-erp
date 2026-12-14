import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { canWorkOn, cardData, templateSections, managesAllCards } from '@/lib/progress';
import { enterpriseInfo } from '@/lib/theme';
import { fmtDate, fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton, PrintButton } from '@/components/client';
import { ProgressCardView } from '@/components/ProgressCardView';
import { saveRemarks, publishCards, unpublishCards, refreshStudents, deleteBatch } from '../../progressActions';

/** One set of progress cards: remarks per student, a preview, publish / unpublish, print. */
export default async function Batch({ params, searchParams }: { params: Promise<{ bid: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_PROGRESS_CARD_PRV', 'CD_PROGRESS_TEMPLATE_PRV']);
  const { bid } = await params;
  const sp = await searchParams;
  const [b] = await sql`select b.*, t.name template_name, (select name from class_f f where f.id = b.class_id order by effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = b.section_id order by effective_start_date desc limit 1) section_name
    from progress_card_batch b join progress_template t on t.id = b.template_id where b.id = ${bid} and b.enterprise_id = ${u.enterpriseId}`;
  if (!b) notFound();
  const work = await canWorkOn(u, b);
  if (!work && !managesAllCards(u)) notFound();
  const pub = b.status_code === 'PUBLISHED';
  const cards = await sql`select c.*, a.assignment_number, (select trim(concat_ws(' ', first_name, last_name)) from person_f f where f.id = c.person_id order by effective_start_date desc limit 1) name
    from progress_card c join assignment a on a.person_id = c.person_id and a.assignment_type = 'STUDENT' where c.batch_id = ${bid} order by name`;
  const remarkSecs = (await templateSections(b.template_id)).filter((x) => x.section_type === 'REMARKS');
  const ent = await enterpriseInfo(u.enterpriseId);
  const back = `/exams/progress/${bid}`;
  const print = s(sp.print) === '1';
  const one = cards.find((c) => String(c.id) === s(sp.card));
  if (print || one) {
    const list = await Promise.all((one ? [one] : cards).map(async (c) => ({ id: String(c.id), data: await cardData(b, c) })));
    return (
      <div className="max-w-4xl">
        <div className="mb-3 flex gap-2 no-print"><Link href={back} className="btn">Back</Link><PrintButton /></div>
        {list.map((c) => <ProgressCardView key={c.id} title={b.title} school={ent?.name} logo={ent?.logo_url} data={c.data} />)}
      </div>
    );
  }
  return (
    <div className="max-w-6xl">
      <PageHeader title={b.title} subtitle={<>{b.class_name}{b.section_name ? ` › ${b.section_name}` : ''} · {b.template_name} · {fmtDate(b.period_from)} – {fmtDate(b.period_to)} · {pub ? <Badge color="green">Published {fmtDateTime(b.published_at)} by {b.published_by}</Badge> : <Badge color="amber">Draft</Badge>}</>}
        actions={<><Link href={`${back}?print=1`} className="btn">Print all</Link><Link href="/exams/progress" className="btn">All card sets</Link></>} />
      <Flash sp={sp} />
      {work && (
        <div className="card mb-4 flex flex-wrap items-center gap-2" data-batch-actions>
          {!pub ? <>
            <form action={publishCards.bind(null, bid)}><Back to={back} /><ConfirmButton className="btn btn-primary" message={`Publish ${cards.length} progress card(s)? Students and parents are notified and see them in the portal; the cards are frozen as they are now.`}>Publish</ConfirmButton></form>
            <form action={refreshStudents.bind(null, bid)}><Back to={back} /><button className="btn">Add new students of the class</button></form>
            <form action={deleteBatch.bind(null, bid)}><Back to={back} /><ConfirmButton className="btn" message="Delete these progress cards and their remarks?">Delete</ConfirmButton></form>
          </> : <form action={unpublishCards.bind(null, bid)}><Back to={back} /><ConfirmButton className="btn" message="Take the cards back to draft? Students and parents stop seeing them until you publish again.">Unpublish (back to draft)</ConfirmButton></form>}
          <span className="muted">{pub ? 'Published cards are frozen – unpublish to change remarks.' : 'Write the remarks, preview a card, then publish.'}</span>
        </div>
      )}
      <form action={saveRemarks.bind(null, bid)} className="card overflow-x-auto" data-remarks>
        <Back to={back} />
        <table className="tbl"><thead><tr><th>Student</th>{remarkSecs.map((r) => <th key={r.id}>{r.title}{r.config?.required && ' *'}</th>)}<th></th></tr></thead>
          <tbody>{cards.map((c) => (
            <tr key={c.id}>
              <td className="whitespace-nowrap"><div className="font-medium">{c.name}</div><div className="text-xs text-slate-500">{c.assignment_number}</div></td>
              {remarkSecs.map((r) => <td key={r.id}><textarea name={`rm_${c.id}_${r.id}`} defaultValue={c.remarks?.[String(r.id)] ?? ''} rows={2} disabled={pub || !work} className="input min-w-64" aria-label={`${r.title} – ${c.name}`} /></td>)}
              <td><Link className="btn btn-sm" href={`${back}?card=${c.id}`}>View card</Link></td>
            </tr>))}</tbody></table>
        {!cards.length && <Empty>No students.</Empty>}
        {!remarkSecs.length && <p className="muted mt-2">This template has no remarks section.</p>}
        {work && !pub && remarkSecs.length > 0 && cards.length > 0 && <button className="btn btn-primary mt-3">Save remarks</button>}
      </form>
    </div>
  );
}
