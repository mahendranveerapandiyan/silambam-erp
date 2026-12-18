import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import type { GuestOutcome, GuestRow } from '@/lib/guestExcel';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { uploadGuestExcel, importGuestExcel } from '../actions';

/** Guest participants from Excel: download the template, upload, check, import. */
export default async function GuestExcel({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_GUEST_PRV');
  const sp = await searchParams;
  const schools = await sql`select id, name from cmp_school where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name`;
  const jobId = s(sp.job);
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and enterprise_id = ${u.enterpriseId} and entity_key = 'cmp_guest'` : [];
  const recent = await sql`select id, title, status_code, creation_date, created_by, jsonb_array_length(rows) n from bulk_job where enterprise_id = ${u.enterpriseId} and entity_key = 'cmp_guest' order by id desc limit 8`;
  const rows = job ? (job.rows as (GuestRow & { check?: GuestOutcome })[]) : [];
  const results = job?.results as GuestOutcome[] | null;
  return (
    <div className="max-w-6xl">
      <PageHeader title="Guest Participants – Excel" subtitle="Add or update many guests at once – e.g. the list another school sends. Rows are checked first; nothing is saved until you import." actions={<Link href="/competitions/guests" className="btn">Guest list</Link>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <div className="card text-sm">
          <h2 className="h2 mb-2">1. Download</h2>
          <div className="flex flex-wrap gap-2"><a className="btn" href="/api/guests/template">Empty template</a><a className="btn" href="/api/guests/template?data=1">All guests (to update)</a></div>
          {schools.length > 0 && <form action="/api/guests/template" className="mt-2 flex gap-2"><input type="hidden" name="data" value="1" /><select name="school" className="input !w-auto">{schools.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="btn">One school&apos;s guests</button></form>}
          <p className="mt-2 text-xs text-slate-500">Columns: School *, Full Name *, Date of Birth *, Gender *, Identity Type, Identity Number, Standard, Weight, Height, contact … A new school is added automatically. A row with a Guest Number – or a known identity number – updates that guest instead of adding a new one.</p>
        </div>
        <form action={uploadGuestExcel} className="card text-sm" data-upload>
          <Back to="/competitions/guests/excel" />
          <h2 className="h2 mb-2">2. Upload &amp; check</h2>
          <input type="file" name="file" accept=".xlsx" required className="input mb-2" />
          <button className="btn btn-primary">Check the file</button>
        </form>
      </div>
      {job && (
        <div className="card mb-4" data-job>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="h2">{job.title} <span className="text-sm font-normal text-slate-500">· {fmtDateTime(job.creation_date)} · {job.created_by}</span></h2>
            {job.status_code === 'CHECKED' && rows.some((r) => r.check?.ok) && <form action={importGuestExcel.bind(null, String(job.id))}><Back to={`/competitions/guests/excel?job=${job.id}`} /><button className="btn btn-primary">3. Import {rows.filter((r) => r.check?.ok).length} ready row(s)</button></form>}
            {job.status_code === 'DONE' && <Badge color="green">Imported</Badge>}
          </div>
          <table className="tbl"><thead><tr><th>Row</th><th>Name</th><th>School</th><th>Action</th><th>Check</th>{results && <th>Result</th>}</tr></thead>
            <tbody>{rows.map((r) => { const c = r.check; const res = results?.find((x) => x.row === r.row); return (
              <tr key={r.row} className={c?.ok ? '' : 'bg-red-50'}><td>{r.row}</td><td>{r.values.full_name}</td><td className="text-sm">{r.values.school}</td><td>{c?.action}</td>
                <td className="text-sm">{c?.ok ? <span className="text-green-700">✓ {c.message}</span> : <span className="text-red-700">✗ {c?.message}</span>}</td>
                {results && <td className="text-sm">{res ? (res.ok ? <span className="text-green-700">✓ {res.number}</span> : <span className="text-red-700">✗ {res.message}</span>) : <span className="text-slate-400">skipped</span>}</td>}</tr>); })}</tbody></table>
        </div>
      )}
      <div className="card"><h2 className="h2 mb-2">Recent uploads</h2>
        {recent.length ? <table className="tbl"><tbody>{recent.map((r) => <tr key={r.id}><td><Link className="link" href={`/competitions/guests/excel?job=${r.id}`}>{r.title}</Link></td><td>{r.n} row(s)</td><td>{r.status_code === 'DONE' ? <Badge color="green">Imported</Badge> : <Badge color="amber">Checked</Badge>}</td><td className="text-xs text-slate-500">{fmtDateTime(r.creation_date)} · {r.created_by}</td></tr>)}</tbody></table> : <Empty>No uploads yet.</Empty>}</div>
    </div>
  );
}
