import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { todayISO } from '@/lib/util';
import { processLabel, sanitizeConfig, PROCESSES } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Field, type SP } from '@/components/ui';
import { TemplateBuilder } from '@/components/cmp/TemplateBuilder';
import { saveEvalTemplate, deleteEvalTemplate } from '../../actions';
import { ConfirmButton } from '@/components/client';

export default async function EvalTemplate({ params, searchParams }: { params: Promise<{ tid: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_SETUP_PRV');
  const { tid } = await params;
  const [t] = await sql`select t.*, s.name sport_name, extract(epoch from t.last_update_date)::bigint v from cmp_eval_template t join cmp_sport s on s.id = t.sport_id where t.id = ${tid} and t.enterprise_id = ${u.enterpriseId}`;
  if (!t) notFound();
  const tie = (await lookupOptions('CMP_TIE_BREAK', todayISO())).map((o) => ({ value: o.value, label: o.label }));
  const back = `/competitions/setup/templates/${tid}`;
  const used = await sql`select distinct c.name from cmp_competition c where c.eval_template_id = ${tid}
    union select distinct c.name from cmp_comp_category cc join cmp_competition c on c.id = cc.competition_id where cc.eval_template_id = ${tid}`;
  return (
    <div className="max-w-7xl">
      <PageHeader title={t.name} subtitle={<>{t.sport_name} · {processLabel(t.process_code)} – {PROCESSES.find((p) => p[0] === t.process_code)?.[2]}</>} actions={<>{used.length ? <span className="self-center text-xs text-slate-500" title={used.map((r) => r.name).join(', ')}>Used by {used.length} competition(s)</span>
          : <form action={deleteEvalTemplate.bind(null, tid)}><Back to={back} /><ConfirmButton className="btn text-red-700" message={`Delete the template ${t.name}?`}>Delete</ConfirmButton></form>}
          <Link href="/competitions/setup/templates" className="btn">All templates</Link></>} />
      <Flash sp={await searchParams} />
      <form action={saveEvalTemplate.bind(null, tid)} key={t.v} className="space-y-4">
        <Back to={back} />
        <div className="card grid gap-3 sm:grid-cols-4">
          <Field label="Name *"><input name="name" required defaultValue={t.name} className="input" /></Field>
          <Field label="Description" className="sm:col-span-2"><input name="description" defaultValue={t.description ?? ''} className="input" /></Field>
          <Field label="Status"><select name="active_flag" defaultValue={t.active_flag} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>
        </div>
        <TemplateBuilder process={t.process_code} initial={sanitizeConfig(t.config, t.process_code)} tieBreaks={tie} />
        <div className="flex justify-end"><button className="btn btn-primary">Save template</button></div>
      </form>
    </div>
  );
}
