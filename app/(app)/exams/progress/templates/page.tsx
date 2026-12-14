import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { PageHeader, Flash, Back, Field, Badge, Empty, type SP } from '@/components/ui';
import { saveTemplate } from '../../progressActions';

export default async function Templates({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_PROGRESS_TEMPLATE_PRV');
  const rows = await sql`select t.*, (select count(*) from progress_template_section s where s.template_id = t.id)::int sections, (select count(*) from progress_card_batch b where b.template_id = t.id)::int used
    from progress_template t where t.enterprise_id = ${u.enterpriseId} order by t.name`;
  return (
    <div className="max-w-5xl">
      <PageHeader title="Progress Card Templates" subtitle="The layout of a progress card: which sections it has and in what order – exam results (one or several exams), attendance, staff remarks / comments and fixed text." />
      <Flash sp={await searchParams} />
      <div className="card mb-4">
        <table className="tbl"><thead><tr><th>Template</th><th>Sections</th><th>Used by</th><th>Active</th></tr></thead>
          <tbody>{rows.map((t) => <tr key={t.id}><td><Link className="link font-medium" href={`/exams/progress/templates/${t.id}`}>{t.name}</Link><div className="text-xs text-slate-500">{t.description}</div></td><td>{t.sections}</td><td>{t.used} card set(s)</td><td>{t.active_flag === 'Y' ? <Badge color="green">Yes</Badge> : <Badge color="gray">No</Badge>}</td></tr>)}</tbody></table>
        {!rows.length && <Empty>No templates yet – create one below.</Empty>}
      </div>
      <form action={saveTemplate.bind(null, null)} className="card grid gap-3 sm:grid-cols-3" data-new-template>
        <Back to="/exams/progress/templates" />
        <Field label="New template name *"><input name="name" required className="input" placeholder="e.g. Term Progress Card" /></Field>
        <Field label="Description" className="sm:col-span-2"><input name="description" className="input" /></Field>
        <div><button className="btn btn-primary">Create template</button></div>
      </form>
    </div>
  );
}
