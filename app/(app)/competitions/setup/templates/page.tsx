import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { sportsOf } from '@/lib/competitions';
import { PROCESSES, processLabel, type TemplateConfig } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Field, Badge, Empty, type SP } from '@/components/ui';
import { createEvalTemplate } from '../actions';

/** Competitions › Evaluation Templates: how participants are evaluated – skills, sparring or option based. */
export default async function EvalTemplates({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_SETUP_PRV');
  const sports = await sportsOf(u.enterpriseId);
  const rows = await sql`select t.*, s.name sport_name,
      ((select count(*) from cmp_competition c where c.eval_template_id = t.id) + (select count(*) from cmp_comp_category cc where cc.eval_template_id = t.id))::int used
    from cmp_eval_template t join cmp_sport s on s.id = t.sport_id where t.enterprise_id = ${u.enterpriseId} order by s.name, t.active_flag desc, t.name`;
  const summary = (c: TemplateConfig) => [c.skills?.length ? `${c.skills.length} skill(s): ${c.skills.map((s) => s.name).join(', ')}` : null,
    c.sparring?.rounds?.length ? `${c.sparring.rounds.filter((r) => !r.extra).length} round(s) + ${c.sparring.rounds.filter((r) => r.extra).length} extra` : null].filter(Boolean).join(' · ');
  return (
    <div className="max-w-6xl">
      <PageHeader title="Evaluation Templates" subtitle="How participants are evaluated, per sport. A template uses one of the standard processes: individual skills, sparring, or option based (skills or sparring – or both in sequence)." />
      <Flash sp={await searchParams} />
      <div className="card mb-4">
        <table className="tbl"><thead><tr><th>Template</th><th>Sport</th><th>Process</th><th>Contents</th><th>Used</th><th>Status</th></tr></thead>
          <tbody>{rows.map((t) => (
            <tr key={t.id}><td><Link className="link font-medium" href={`/competitions/setup/templates/${t.id}`}>{t.name}</Link><div className="text-xs text-slate-500">{t.description}</div></td>
              <td>{t.sport_name}</td><td>{processLabel(t.process_code)}</td><td className="text-sm">{summary(t.config)}</td><td className="text-sm">{t.used ? `${t.used} competition / category` : <span className="text-slate-400">not used – can be deleted</span>}</td>
              <td>{t.active_flag === 'Y' ? <Badge color="green">Active</Badge> : <Badge color="gray">Inactive</Badge>}</td></tr>))}</tbody></table>
        {!rows.length && <Empty>No templates yet.</Empty>}
      </div>
      <form action={createEvalTemplate} className="card grid gap-3 sm:grid-cols-4">
        <Back to="/competitions/setup/templates" />
        <h2 className="h2 sm:col-span-4">New template</h2>
        <Field label="Sport *"><select name="sport_id" className="input">{sports.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Evaluation process *"><select name="process_code" className="input">{PROCESSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Name *"><input name="name" required className="input" placeholder="e.g. Stick Fight – Option Based" /></Field>
        <Field label="Description"><input name="description" className="input" /></Field>
        <div className="sm:col-span-4 text-xs text-slate-500">{PROCESSES.map(([, l, d]) => <div key={l}><b>{l}:</b> {d}</div>)}</div>
        <div><button className="btn btn-primary">Create</button></div>
      </form>
    </div>
  );
}
