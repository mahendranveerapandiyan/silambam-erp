import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { cardClasses, managesAllCards } from '@/lib/progress';
import { fmtDate, fmtDateTime, todayISO } from '@/lib/util';
import { PageHeader, Flash, Back, Field, Select, Badge, Empty, type SP } from '@/components/ui';
import { MultiPick } from '@/components/MultiPick';
import { createBatch } from '../progressActions';

/** Progress Cards: the card sets of my classes (all for administrators) and making a new set. */
export default async function ProgressCards({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv(['CD_PROGRESS_CARD_PRV', 'CD_PROGRESS_TEMPLATE_PRV']);
  const today = todayISO();
  const all = managesAllCards(u);
  const classes = await cardClasses(u, today);
  const keys = classes.map((c) => `${c.class_id}:${c.section_id}`);
  const batches = await sql`select b.*, t.name template_name, (select count(*) from progress_card c where c.batch_id = b.id)::int cards,
      (select name from class_f f where f.id = b.class_id order by effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = b.section_id order by effective_start_date desc limit 1) section_name
    from progress_card_batch b join progress_template t on t.id = b.template_id
    where b.enterprise_id = ${u.enterpriseId} ${all ? sql`` : sql`and (b.class_id::text || ':' || coalesce(b.section_id::text, '')) in ${sql(keys.length ? keys : ['-'])}`}
    order by b.creation_date desc limit 200`;
  const templates = (await sql`select id, name from progress_template where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name`).map((t) => ({ value: String(t.id), label: t.name }));
  const [ay] = await sql`select * from academic_year where enterprise_id = ${u.enterpriseId} and ${today}::date between start_date and end_date`;
  const exams = (await sql`select id, name, exam_date, status_code from exam where enterprise_id = ${u.enterpriseId} and status_code <> 'DRAFT' ${ay ? sql`and academic_year_id = ${ay.id}` : sql``} order by exam_date desc limit 300`)
    .map((e) => ({ value: String(e.id), label: `${e.name} · ${fmtDate(e.exam_date)}${e.status_code === 'PUBLISHED' ? '' : ' (results not published)'}` }));
  return (
    <div className="max-w-6xl">
      <PageHeader title="Progress Cards" subtitle={all ? 'Card sets of every class.' : 'Card sets of your classes. Write the remarks and publish – students and parents then see the cards in the portal.'} />
      <Flash sp={await searchParams} />
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl"><thead><tr><th>Title</th><th>Class › Section</th><th>Template</th><th>Period</th><th>Cards</th><th>Status</th></tr></thead>
          <tbody>{batches.map((b) => <tr key={b.id}><td><Link className="link font-medium" href={`/exams/progress/${b.id}`}>{b.title}</Link></td><td>{b.class_name}{b.section_name ? ` › ${b.section_name}` : ''}</td><td>{b.template_name}</td>
            <td className="text-sm">{fmtDate(b.period_from)} – {fmtDate(b.period_to)}</td><td>{b.cards}</td>
            <td>{b.status_code === 'PUBLISHED' ? <><Badge color="green">Published</Badge><div className="text-xs text-slate-500">{fmtDateTime(b.published_at)}</div></> : <Badge color="amber">Draft</Badge>}</td></tr>)}</tbody></table>
        {!batches.length && <Empty>No progress cards yet.</Empty>}
      </div>
      {templates.length === 0 ? <div className="card text-sm">No progress card template yet. {u.roles.includes('ADMIN') ? <Link className="link" href="/exams/progress/templates">Create one</Link> : 'Ask the administrator to create one.'}</div>
        : !classes.length ? <div className="card text-sm">You are not class incharge of any class today.</div> : (
        <form action={createBatch} className="card space-y-3" data-new-batch>
          <Back to="/exams/progress" />
          <h2 className="h2">Make progress cards</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Template *"><Select name="template_id" options={templates} value={templates[0]?.value} empty={false} /></Field>
            <Field label="Title on the cards *" className="sm:col-span-3"><input name="title" required className="input" placeholder="e.g. Term 1 Progress Card 2026-27" /></Field>
            <Field label="Class › Section *" className="sm:col-span-2"><Select name="cls" options={classes.map((c) => ({ value: `${c.class_id}:${c.section_id}`, label: c.label }))} empty="Choose…" required /></Field>
            <Field label="Period from *"><input type="date" name="period_from" required defaultValue={ay?.start_date ?? today} className="input" /></Field>
            <Field label="Period to *"><input type="date" name="period_to" required defaultValue={today} className="input" /></Field>
          </div>
          <div><span className="label">Exams shown on the cards</span><MultiPick name="exam_ids" options={exams} emptyText="None chosen" /><span className="mt-0.5 block text-xs text-slate-500">For templates with an exam results section. Only published results appear on the cards.</span></div>
          <button className="btn btn-primary">Make cards</button>
        </form>
      )}
    </div>
  );
}
