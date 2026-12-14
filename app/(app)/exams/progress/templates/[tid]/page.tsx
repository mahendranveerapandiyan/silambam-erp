import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql, type Row } from '@/lib/db';
import { SECTION_TYPES } from '@/lib/progress';
import { PageHeader, Flash, Back, Field, Badge, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { ShowInForm } from '@/components/ShowInForm';
import { saveTemplate, saveSection } from '../../../progressActions';

const typeLabel = Object.fromEntries(SECTION_TYPES);

/** One template: its details and its sections (add, change, reorder, remove). */
export default async function TemplatePage({ params, searchParams }: { params: Promise<{ tid: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_PROGRESS_TEMPLATE_PRV');
  const { tid } = await params;
  const [t] = await sql`select * from progress_template where id = ${tid} and enterprise_id = ${u.enterpriseId}`;
  if (!t) notFound();
  const secs = await sql`select * from progress_template_section where template_id = ${tid} order by seq, id`;
  const back = `/exams/progress/templates/${tid}`;
  const Cfg = ({ s }: { s?: Row }) => {
    const c = s?.config ?? {};
    const yes = (n: string, def = true) => (c[n] === undefined ? def : !!c[n]);
    return (
      <div className="sm:col-span-4">
        <ShowInForm select="section_type" />
        <div data-show-when="EXAM_RESULTS" className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-1">Exams on the card <select name="mode" defaultValue={c.mode ?? 'MANY'} className="input w-auto"><option value="MANY">One or several</option><option value="ONE">Exactly one</option></select></label>
          {[['show_marks', 'Subject marks'], ['show_total', 'Total'], ['show_pct', '%'], ['show_rating', 'Rating'], ['show_result', 'Result']].map(([n, l]) => <label key={n} className="flex items-center gap-1"><input type="checkbox" name={n} value="Y" defaultChecked={yes(n)} /> {l}</label>)}
        </div>
        <div data-show-when="ATTENDANCE" className="text-sm"><label className="flex items-center gap-1"><input type="checkbox" name="monthly" value="Y" defaultChecked={!!c.monthly} /> Also show month by month</label></div>
        <div data-show-when="REMARKS" className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-1">Written by <input name="by" defaultValue={c.by ?? ''} className="input w-56" placeholder="e.g. Class Incharge" /></label>
          <label className="flex items-center gap-1"><input type="checkbox" name="required" value="Y" defaultChecked={!!c.required} /> Required before publishing</label>
        </div>
        <div data-show-when="TEXT"><textarea name="text" rows={2} defaultValue={c.text ?? ''} className="input" placeholder="Shown on every card, e.g. signature lines or instructions" /></div>
      </div>
    );
  };
  const SectionForm = ({ s }: { s?: Row }) => {
    return (
      <form action={saveSection.bind(null, tid, s ? String(s.id) : null)} className={`grid items-end gap-2 sm:grid-cols-4 ${s ? 'border-b border-slate-100 pb-3' : 'rounded bg-green-50 p-2'}`} data-section={s ? s.section_type : 'new'}>
        <Back to={back} />
        <Field label="Order"><input name="seq" type="number" defaultValue={s?.seq ?? ((secs.at(-1)?.seq ?? 0) + 10)} className="input" /></Field>
        <Field label="Type"><select name="section_type" defaultValue={s?.section_type ?? 'REMARKS'} className="input">{SECTION_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Title on the card" className="sm:col-span-2"><input name="title" defaultValue={s?.title ?? ''} required className="input" /></Field>
        <Cfg s={s} />
        <div className="flex gap-2 sm:col-span-4">
          <button className="btn btn-sm">{s ? 'Save' : 'Add section'}</button>
          {s && <ConfirmButton className="btn btn-sm" name="_delete" value="1" message={`Remove the section “${s.title}”?`}>Remove</ConfirmButton>}
        </div>
      </form>
    );
  };
  return (
    <div className="max-w-5xl">
      <PageHeader title={t.name} subtitle="Sections are shown on the card in this order." actions={<Link href="/exams/progress/templates" className="btn">All templates</Link>} />
      <Flash sp={await searchParams} />
      <form action={saveTemplate.bind(null, tid)} className="card mb-4 grid items-end gap-3 sm:grid-cols-4">
        <Back to={back} />
        <Field label="Name *"><input name="name" defaultValue={t.name} required className="input" /></Field>
        <Field label="Description" className="sm:col-span-2"><input name="description" defaultValue={t.description ?? ''} className="input" /></Field>
        <Field label="Active"><select name="active_flag" defaultValue={t.active_flag} className="input"><option value="Y">Yes</option><option value="N">No</option></select></Field>
        <div><button className="btn btn-sm">Save</button></div>
      </form>
      <div className="card space-y-3">
        <h2 className="h2">Sections</h2>
        {secs.map((s) => <div key={s.id}><div className="mb-1 text-xs text-slate-500"><Badge color="blue">{typeLabel[s.section_type]}</Badge></div><SectionForm s={s} /></div>)}
        <SectionForm />
      </div>
    </div>
  );
}
