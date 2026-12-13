import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { RULE_PAGES, rulePage, fieldRules } from '@/lib/fieldRules';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit } from '@/components/client';
import { saveFieldRules } from '../actions';

/** Configuration › Mandatory Fields: pick a page, tick the fields that must be filled in. */
export default async function MandatoryFields({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FIELD_RULE_PRV');
  const sp = await searchParams;
  const page = rulePage(s(sp.page) ?? '') ?? RULE_PAGES[0];
  const rules = await fieldRules(u.enterpriseId, page.code);
  const counts = Object.fromEntries((await sql`select page_code, count(*)::int n from field_rule where enterprise_id = ${u.enterpriseId} and required_flag = 'Y' group by 1`).map((r) => [r.page_code, r.n]));
  const extra = await sql`select label, required_flag from additional_field where enterprise_id = ${u.enterpriseId} and context_code = ${page.code} and active_flag = 'Y' order by display_seq, label`;
  const write = can(u, 'CD_FIELD_RULE_PRV', 'WRITE');
  const groups = [...new Set(RULE_PAGES.map((p) => p.group))];
  return (
    <div className="max-w-5xl">
      <PageHeader title="Mandatory Fields" subtitle="Choose a page, then tick the fields that must be filled in. The page shows them with * and refuses to save without them." />
      <Flash sp={sp} />
      <form className="card mb-4 flex flex-wrap items-center gap-2">
        <span className="label mb-0">Page</span>
        <select name="page" defaultValue={page.code} className="input max-w-lg" aria-label="Page">
          {groups.map((g) => <optgroup key={g} label={g}>{RULE_PAGES.filter((p) => p.group === g).map((p) => <option key={p.code} value={p.code}>{p.label}{counts[p.code] ? ` (${counts[p.code]} mandatory)` : ''}</option>)}</optgroup>)}
        </select>
        <AutoSubmit />
      </form>
      <form action={saveFieldRules.bind(null, page.code)} className="card" data-rules={page.code}>
        <Back to={`/config/mandatory-fields?page=${encodeURIComponent(page.code)}`} />
        <h2 className="h2">{page.label}</h2>
        {page.note && <p className="muted mb-3">{page.note}</p>}
        <table className="tbl"><thead><tr><th>Field</th><th className="w-40">Mandatory</th></tr></thead>
          <tbody>{page.fields.map((x) => (
            <tr key={x.name}>
              <td>{x.label} <span className="font-mono text-xs text-slate-400">{x.name}</span></td>
              <td>{x.locked ? <Badge color="gray">Always</Badge>
                : <label className="flex items-center gap-2"><input type="checkbox" name="required" value={x.name} defaultChecked={rules[x.name] === 'Y'} disabled={!write} aria-label={`${x.label} mandatory`} /> {rules[x.name] === 'Y' ? 'Yes' : 'No'}</label>}</td>
            </tr>))}</tbody></table>
        {extra.length > 0 && <p className="muted mt-3">Additional fields on this page: {extra.map((e) => `${e.label}${e.required_flag === 'Y' ? ' (mandatory)' : ''}`).join(', ')} – set them on <Link className="link" href={`/config/fields?context=${encodeURIComponent(page.code)}`}>Additional Fields</Link>.</p>}
        {!page.fields.length && <Empty />}
        {write && <button className="btn btn-primary mt-4">Save</button>}
        <p className="muted mt-2">“Always” fields are needed by the system and cannot be made optional.</p>
      </form>
    </div>
  );
}
