import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { RULE_PAGES, rulePage, fieldSettings } from '@/lib/fieldRules';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit } from '@/components/client';
import { saveFieldRules } from '../actions';

/** Configuration › Field Settings: pick a page, tick the fields that must be filled in. */
export default async function MandatoryFields({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FIELD_RULE_PRV');
  const sp = await searchParams;
  const page = rulePage(s(sp.page) ?? '') ?? RULE_PAGES[0];
  const rules = await fieldSettings(u.enterpriseId, page.code);
  const counts = Object.fromEntries((await sql`select page_code, count(*) filter (where required_flag = 'Y' and visible_flag = 'Y')::int m, count(*) filter (where visible_flag = 'N')::int h from field_rule where enterprise_id = ${u.enterpriseId} group by 1`).map((r) => [r.page_code, [r.m, r.h].map((n, i) => (n ? `${n} ${i ? 'hidden' : 'mandatory'}` : '')).filter(Boolean).join(', ')]));
  const extra = await sql`select label, required_flag from additional_field where enterprise_id = ${u.enterpriseId} and context_code = ${page.code} and active_flag = 'Y' order by display_seq, label`;
  const write = can(u, 'CD_FIELD_RULE_PRV', 'WRITE');
  const groups = [...new Set(RULE_PAGES.map((p) => p.group))];
  return (
    <div className="max-w-5xl">
      <PageHeader title="Field Settings" subtitle="Choose a page, then choose which fields are shown and which must be filled in. Mandatory fields show * and the page refuses to save without them. A hidden field keeps any value already saved." />
      <Flash sp={sp} />
      <form className="card mb-4 flex flex-wrap items-center gap-2">
        <span className="label mb-0">Page</span>
        <select name="page" defaultValue={page.code} className="input max-w-lg" aria-label="Page">
          {groups.map((g) => <optgroup key={g} label={g}>{RULE_PAGES.filter((p) => p.group === g).map((p) => <option key={p.code} value={p.code}>{p.label}{counts[p.code] ? ` (${counts[p.code]})` : ''}</option>)}</optgroup>)}
        </select>
        <AutoSubmit />
      </form>
      <form action={saveFieldRules.bind(null, page.code)} className="card" data-rules={page.code}>
        <Back to={`/config/mandatory-fields?page=${encodeURIComponent(page.code)}`} />
        <h2 className="h2">{page.label}</h2>
        {page.note && <p className="muted mb-3">{page.note}</p>}
        <table className="tbl"><thead><tr><th>Field</th><th className="w-32">Visible</th><th className="w-32">Mandatory</th></tr></thead>
          <tbody>{page.fields.map((x) => {
            const st = rules[x.name];
            const visible = st?.visible !== false;
            return (
              <tr key={x.name} className={visible ? '' : 'bg-slate-50 text-slate-500'} data-field={x.name}>
                <td>{x.label} <span className="font-mono text-xs text-slate-400">{x.name}</span></td>
                {x.locked ? <><td><Badge color="gray">Always</Badge></td><td><Badge color="gray">Always</Badge></td></> : <>
                  <td><label className="flex items-center gap-2"><input type="checkbox" name="visible" value={x.name} defaultChecked={visible} disabled={!write} aria-label={`${x.label} visible`} /> {visible ? 'Shown' : 'Hidden'}</label></td>
                  <td><label className="flex items-center gap-2"><input type="checkbox" name="required" value={x.name} defaultChecked={!!st?.required && visible} disabled={!write} aria-label={`${x.label} mandatory`} /> {st?.required && visible ? 'Yes' : 'No'}</label></td></>}
              </tr>);
          })}</tbody></table>
        {extra.length > 0 && <p className="muted mt-3">Additional fields on this page: {extra.map((e) => `${e.label}${e.required_flag === 'Y' ? ' (mandatory)' : ''}`).join(', ')} – set them on <Link className="link" href={`/config/fields?context=${encodeURIComponent(page.code)}`}>Additional Fields</Link>.</p>}
        {!page.fields.length && <Empty />}
        {write && <button className="btn btn-primary mt-4">Save</button>}
        <p className="muted mt-2">“Always” fields are needed by the system: they are always shown and mandatory. A hidden field cannot be mandatory.</p>
      </form>
    </div>
  );
}
