import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lookupOptions } from '@/lib/lookups';
import { sportsOf, typeLabel, COMP_TYPES } from '@/lib/competitions';
import { CATEGORY_FIELDS, OPERATORS, ruleText, studentFacts, ruleFails, type Rule } from '@/lib/tournament';
import { PageHeader, Flash, Back, Field, Badge, Empty, type SP, s } from '@/components/ui';
import { ShowFor } from '@/components/client';
import { RuleRows } from '@/components/cmp/RuleRows';
import { saveCategory } from '../actions';

/** Competitions › Categories: per sport and level; individual categories by rules (age, gender, weight …), team categories by number of teams. */
export default async function CmpCategories({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_SETUP_PRV');
  const sp = await searchParams;
  const asOf = await getAsOf();
  const sports = await sportsOf(u.enterpriseId, true);
  const sportId = s(sp.sport) ?? String(sports[0]?.id ?? '');
  const levels = await sql`select * from cmp_level where sport_id = ${sportId || 0} order by level_no`;
  const cats = await sql`select c.*, l.level_no, l.name level_name from cmp_category c left join cmp_level l on l.id = c.level_id
    where c.enterprise_id = ${u.enterpriseId} and c.sport_id = ${sportId || 0} order by c.active_flag desc, l.level_no, c.competition_type, c.name`;
  const rules = cats.length ? await sql`select * from cmp_category_rule where category_id in ${sql(cats.map((c) => c.id))} order by id` : [];
  const options: Record<string, { value: string; label: string }[]> = {};
  for (const f of CATEGORY_FIELDS) {
    if (f.lookup) options[f.code] = (await lookupOptions(f.lookup, asOf)).map((o) => ({ value: o.value, label: o.label }));
    if (f.ref) options[f.code] = (await refOptions(f.ref, u.enterpriseId, asOf)).map((o) => ({ value: String(o.value), label: o.label }));
  }
  const describe = (r: Rule) => ruleText(r, (f, v) => options[f]?.find((o) => o.value === v)?.label ?? v);
  const rulesOf = (id: unknown) => rules.filter((r) => String(r.category_id) === String(id)) as unknown as Rule[];
  const facts = await studentFacts(u.enterpriseId, asOf);
  const edit = cats.find((c) => String(c.id) === s(sp.edit));
  const back = `/competitions/setup/categories?sport=${sportId}${edit ? `&edit=${edit.id}` : ''}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title="Competition Categories" subtitle="Each sport and level can have many categories. Individual categories say who may enter (e.g. Boys aged 8 to 10); team categories set the number of teams and members." />
      <Flash sp={sp} />
      <form className="mb-3 flex items-center gap-2 text-sm">Sport
        <select name="sport" defaultValue={sportId} className="input !w-auto">{sports.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="btn">Show</button></form>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl"><thead><tr><th>Category</th><th>Level</th><th>Type</th><th>Who may enter</th><th>Students matching today</th><th>Status</th><th /></tr></thead>
          <tbody>{cats.map((c) => (
            <tr key={c.id} className={edit?.id === c.id ? 'bg-sky-50' : ''} data-cat={c.name}>
              <td className="font-medium">{c.name}<div className="text-xs text-slate-500">{c.code}</div></td>
              <td>{c.level_no ? `${c.level_no} · ${c.level_name}` : '—'}</td><td>{typeLabel(c.competition_type)}</td>
              <td className="text-sm">{c.competition_type === 'TEAM' && <div>{`${c.min_teams}–${c.max_teams} teams${c.min_members ? ` · ${c.min_members}–${c.max_members ?? '?'} members each` : ''}`}</div>}
                {c.competition_type === 'TEAM' && rulesOf(c.id).length > 0 && <span className="text-slate-500">members: </span>}
                {rulesOf(c.id).map(describe).join(' and ') || <span className="text-slate-400">{c.competition_type === 'TEAM' ? 'any members' : 'everyone'}</span>}</td>
              <td>{facts.filter((f) => rulesOf(c.id).every((r) => !ruleFails(r, f.facts, describe))).length}</td>
              <td>{c.active_flag === 'Y' ? <Badge color="green">Active</Badge> : <Badge color="gray">Inactive</Badge>}</td>
              <td><Link className="link" href={`/competitions/setup/categories?sport=${sportId}&edit=${c.id}`}>Edit</Link></td>
            </tr>))}</tbody></table>
        {!cats.length && <Empty>No categories for this sport yet.</Empty>}
      </div>
      <form action={saveCategory.bind(null, edit ? String(edit.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={edit ? String(edit.id) : 'new'} data-category-form>
        <Back to={back} /><input type="hidden" name="sport_id" value={sportId} />
        <h2 className="h2 sm:col-span-4">{edit ? `Edit ${edit.name}` : 'Add a category'}</h2>
        <Field label="Name *"><input name="name" required defaultValue={edit?.name} className="input" placeholder="e.g. Boys – Age 8 to 10" /></Field>
        <Field label="Code"><input name="code" defaultValue={edit?.code ?? ''} className="input" /></Field>
        <Field label="Competition level *"><select name="level_id" required defaultValue={edit?.level_id ?? levels[0]?.id} className="input">{levels.map((l) => <option key={l.id} value={l.id}>{l.level_no} · {l.name}</option>)}</select></Field>
        <Field label="Competition type *"><select name="competition_type" defaultValue={edit?.competition_type ?? 'INDIVIDUAL'} className="input">{COMP_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <ShowFor select="competition_type" />
        <div className="sm:col-span-4" data-category-rules>
          <div className="label mb-1">Who may enter <span className="normal-case text-slate-500" data-show-for-competition_type="TEAM">– for a team category every member (and the substitute) must meet these rules</span></div>
          <RuleRows fields={CATEGORY_FIELDS.map((f) => ({ code: f.code, label: f.label, kind: f.kind }))} operators={OPERATORS} options={options} initial={edit ? rulesOf(edit.id) : []} />
        </div>
        <div className="grid gap-3 sm:col-span-4 sm:grid-cols-4" data-show-for-competition_type="TEAM">
          <Field label="Minimum teams *"><input name="min_teams" type="number" min={1} defaultValue={edit?.min_teams ?? 2} className="input" /></Field>
          <Field label="Maximum teams *"><input name="max_teams" type="number" min={1} defaultValue={edit?.max_teams ?? 16} className="input" /></Field>
          <Field label="Members per team – min"><input name="min_members" type="number" min={1} defaultValue={edit?.min_members ?? ''} className="input" /></Field>
          <Field label="Members per team – max"><input name="max_members" type="number" min={1} defaultValue={edit?.max_members ?? ''} className="input" /></Field>
        </div>
        <Field label="Description" className="sm:col-span-3"><input name="description" defaultValue={edit?.description ?? ''} className="input" /></Field>
        <Field label="Status"><select name="active_flag" defaultValue={edit?.active_flag ?? 'Y'} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>
        <div><button className="btn btn-primary">Save category</button>{edit && <Link href={`/competitions/setup/categories?sport=${sportId}`} className="btn ml-2">New</Link>}</div>
      </form>
    </div>
  );
}
