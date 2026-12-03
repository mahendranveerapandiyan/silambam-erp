import { STUDENT_AREAS, AREA_LABEL } from '@/lib/controls';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getAsOf } from '@/lib/asof';
import { lookupOptions } from '@/lib/lookups';
import { PageHeader, Flash, Field, Select, type SP } from '@/components/ui';
import { saveEnterprise, saveCodeRules, saveGstLookup } from '../actions';
import { CODE_ENTITIES, codeRules, previewCode, codeLabel } from '@/lib/structureCodes';
import { getEntity } from '@/lib/entities';
import { EditableForm } from '@/components/EditMode';

export default async function EnterprisePage({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ENTERPRISE_PRV');
  const write = can(u, 'CD_ENTERPRISE_PRV', 'WRITE');
  const asOf = await getAsOf();
  const [e] = await sql`select *, logo_data is not null has_logo,
    case when logo_data is not null then '/api/logo?e=' || id || '&v=' || substr(md5(logo_data), 1, 12) end logo_url from enterprise where id = ${u.enterpriseId}`;
  const [countries, currencies, zones] = [await lookupOptions('COUNTRY', asOf), await lookupOptions('CURRENCY', asOf), await lookupOptions('TIMEZONE', asOf)];
  const locked = e.code_locked_flag === 'Y';
  return (
    <div className="max-w-5xl">
      <PageHeader title="Enterprise" subtitle="Top of the enterprise structure: Enterprise → Division → Legal Employer → Business Unit → Class → Section. Academic years are defined at this level." />
      <Flash sp={await searchParams} />
      <EditableForm action={saveEnterprise} canEdit={write}>
        <div className="grid-form">
          <Field label={locked ? 'Code (locked)' : 'Code *'} help={locked ? 'Cannot be changed once saved' : 'Locked after you save'}>
            {locked ? <input value={e.code} disabled className="input" /> : <input name="code" defaultValue={e.code} required pattern="[A-Za-z0-9_-]{2,20}" className="input uppercase" />}
          </Field>
          <Field label="Name *"><input name="name" defaultValue={e.name} required className="input" /></Field>
          <Field label="Short Name (shown in header)"><input name="short_name" defaultValue={e.short_name ?? ''} className="input" /></Field>
          <Field label="Registration Number"><input name="registration_number" defaultValue={e.registration_number ?? ''} className="input" /></Field>
          <Field label="Tax Number (GST / PAN)"><input name="tax_number" defaultValue={e.tax_number ?? ''} className="input" /></Field>
          <Field label="Country"><Select name="country_code" options={countries} value={e.country_code} /></Field>
          <Field label="Default Currency"><Select name="currency_code" options={currencies} value={e.currency_code} /></Field>
          <Field label="Time Zone"><Select name="timezone" options={zones} value={e.timezone} empty={false} /></Field>
          <Field label="Phone"><input name="phone" defaultValue={e.phone ?? ''} className="input" /></Field>
          <Field label="Email"><input name="email" defaultValue={e.email ?? ''} className="input" /></Field>
          <Field label="Website"><input name="website" defaultValue={e.website ?? ''} className="input" /></Field>
          <Field label="Address" className="sm:col-span-2 lg:col-span-3"><textarea name="address" defaultValue={e.address ?? ''} className="input" rows={2} /></Field>
          <Field label="Logo (PNG/JPG, max 2 MB)"><input type="file" name="logo" accept="image/*" className="input" /></Field>
          <div className="sm:col-span-2 lg:col-span-3 rounded border border-slate-200 p-3">
            <span className="label">Controls</span>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="incharge_fees_flag" value="Y" defaultChecked={e.incharge_fees_flag !== 'N'} className="mt-1" />
              <span><b>Fees are managed by class incharges</b><span className="block text-xs text-slate-500">Ticked: class incharges use the fee entries their role allows. Unticked: the fee menu entries and fee buttons are disabled (greyed, with a lock) for class incharges – their role privileges stay as they are. Administrators and accountants are not affected.</span></span></label>
            <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" name="staff_admission_flag" value="Y" defaultChecked={e.staff_admission_flag !== 'N'} className="mt-1" />
              <span><b>Staff can admit students</b><span className="block text-xs text-slate-500">Ticked: staff and incharges use the Admission Form (sent for approval). Unticked: the Admission Form menu entry and button are disabled for everyone except administrators – role privileges stay as they are.</span></span></label>
            <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" name="staff_student_edit_flag" value="Y" defaultChecked={!!e.staff_student_edit} className="mt-1" />
              <span><b>Staff can change student details</b><span className="block text-xs text-slate-500">Ticked: staff and class incharges may change only the sections ticked below (administrators can change everything). Unticked: staff cannot change any student details. Every change still sends the FYI notifications set in Approval Rules › Student Details Changed.</span></span></label>
            <div className="ml-6 mt-1 flex flex-wrap gap-x-4 gap-y-1" data-student-areas>
              {STUDENT_AREAS.map((a) => <label key={a} className="flex items-center gap-1 text-sm"><input type="checkbox" name="staff_student_area" value={a} defaultChecked={String(e.staff_student_edit ?? '').split(',').includes(a)} /> {AREA_LABEL[a]}</label>)}
            </div>
          </div>
          {e.has_logo && (
            <div className="flex items-end gap-3"><img src={e.logo_url} alt="logo" className="h-14 rounded border bg-white p-1" />
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="remove_logo" value="Y" /> Remove logo</label></div>
          )}
        </div>
      </EditableForm>
      <CodeGeneration />
      <GstLookup />
    </div>
  );

  async function GstLookup() {
    const [g] = await sql`select gst_lookup_url, gst_lookup_key is not null and gst_lookup_key <> '' has_key from enterprise where id = ${u.enterpriseId}`;
    return (
      <div className="mt-6" id="gst-lookup">
        <h2 className="h2">GST Number Lookup</h2>
        <p className="muted mb-2">Fills the registered name and address when a GSTIN is typed on a customer / supplier. It needs an account with a GST lookup provider (for example gstincheck.co.in or a GST Suvidha Provider): put their address with <code>{'{gstin}'}</code> and <code>{'{key}'}</code> where the GSTIN and your API key go, and the API key.</p>
        <form action={saveGstLookup} className="card grid items-end gap-3 sm:grid-cols-3">
          <Field label="Lookup address (URL)" className="sm:col-span-2"><input name="gst_lookup_url" defaultValue={g?.gst_lookup_url ?? ''} placeholder="https://sheet.gstincheck.co.in/check/{key}/{gstin}" className="input font-mono text-sm" disabled={!write} /></Field>
          <Field label="API key" help={g?.has_key ? 'Saved – leave empty to keep it' : 'Not set'}><input name="gst_lookup_key" type="password" autoComplete="off" className="input" disabled={!write} /></Field>
          {write && <div className="flex gap-2 sm:col-span-3"><button className="btn btn-primary">Save</button>{g?.gst_lookup_url && <button className="btn" name="clear" value="1">Turn off</button>}</div>}
        </form>
      </div>
    );
  }

  async function CodeGeneration() {
    const rules = await codeRules(u.enterpriseId);
    const next = new Map(await Promise.all(CODE_ENTITIES.map(async (k) => [k, await previewCode(u.enterpriseId, k)] as const)));
    const seps: [string, string][] = [['-', '-  (BR-001)'], ['', 'none (BR001)'], ['_', '_  (BR_001)'], ['/', '/  (BR/001)'], ['.', '.  (BR.001)']];
    return (
      <div className="mt-6">
        <h2 className="h2">Code Generation</h2>
        <p className="muted mb-2">For each kind of record, choose whether its code is typed by the user (Manual) or generated (Automatic): prefix, separator, number length and the starting number – e.g. BR - 3 digits from 1 gives BR-001, BR-002 … Codes already in use are skipped.</p>
        <EditableForm action={saveCodeRules} canEdit={write}>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Record</th><th>Code</th><th>Prefix</th><th>Separator</th><th>Number length</th><th>Starting number</th><th>Next code</th></tr></thead>
              <tbody>{CODE_ENTITIES.map((k) => {
                const r = rules.get(k);
                return (
                  <tr key={k}>
                    <td className="font-medium">{codeLabel(k)}</td>
                    <td><select name={`m_${k}`} defaultValue={r?.method_code ?? 'MANUAL'} className="input w-32" aria-label={`${codeLabel(k)} code`}><option value="MANUAL">Manual</option><option value="AUTO">Automatic</option></select></td>
                    <td><input name={`p_${k}`} defaultValue={r?.prefix ?? ''} maxLength={10} placeholder="e.g. BR" className="input w-24 uppercase" aria-label={`${codeLabel(k)} prefix`} /></td>
                    <td><select name={`s_${k}`} defaultValue={r ? r.separator ?? '' : '-'} className="input w-36" aria-label={`${codeLabel(k)} separator`}>{seps.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></td>
                    <td><input name={`d_${k}`} type="number" min="1" max="10" defaultValue={r?.digits ?? 3} className="input w-20" aria-label={`${codeLabel(k)} length`} /></td>
                    <td><input name={`n_${k}`} type="number" min="0" defaultValue={r?.start_no ?? 1} className="input w-24" aria-label={`${codeLabel(k)} start`} /></td>
                    <td className="font-mono text-sm">{next.get(k) ?? <span className="font-sans text-xs text-slate-400">typed by the user</span>}</td>
                  </tr>);
              })}</tbody>
            </table>
          </div>
        </EditableForm>
      </div>
    );
  }
}
