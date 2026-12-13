import Link from 'next/link';
import type { SessionUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import type { Checked, Result } from '@/lib/bulkPeople';
import type { PersonKind } from '@/lib/people';
import { fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, s } from '../ui';
import { ConfirmButton } from '../client';
import { uploadBulk, runBulk } from '@/app/(app)/people/bulkActions';

/** Students / Staff › Bulk Upload (Excel): template → upload & check → import → results. */
export async function BulkUpload({ u, kind, sp }: { u: SessionUser; kind: PersonKind; sp: Record<string, any> }) {
  const stu = kind === 'STUDENT';
  const base = stu ? '/students' : '/staff';
  const jobId = s(sp.job);
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = ${kind} and job_type = 'UPLOAD'` : [];
  const recent = await sql`select id, title, status_code, creation_date, created_by, jsonb_array_length(rows) n,
      (select count(*) from jsonb_array_elements(rows) x where (x->>'ok')::boolean) ok,
      (select count(*) from jsonb_array_elements(coalesce(results, '[]'::jsonb)) x where (x->>'ok')::boolean) done
    from bulk_job where enterprise_id = ${u.enterpriseId} and person_kind = ${kind} and job_type = 'UPLOAD' order by id desc limit 10`;
  const rows = (job?.rows ?? []) as Checked[];
  const results = (job?.results ?? null) as Result[] | null;
  const ready = rows.filter((r) => r.ok).length;
  return (
    <div className="max-w-6xl">
      <PageHeader title={`Bulk Upload – ${stu ? 'Students' : 'Staff'}`} subtitle={`Add many ${stu ? 'students' : 'staff members'} at once from an Excel sheet.`} actions={<Link href={base} className="btn">Back</Link>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <div className="card">
          <h2 className="h2">1. Download the template</h2>
          <p className="mb-3 text-sm">One row per {stu ? 'student' : 'staff member'}. Columns marked * must be filled; the drop-downs list the values you can use (the <b>Lists</b> sheet), and the <b>Read me</b> sheet explains each column. Field Settings and additional fields are included.</p>
          <a className="btn btn-primary" href={`/api/bulk/template?kind=${kind}`} data-template>Download Excel template</a>
        </div>
        <form action={uploadBulk.bind(null, kind)} className="card" data-upload>
          <Back to={`${base}/bulk`} />
          <h2 className="h2">2. Upload the filled-in sheet</h2>
          <p className="mb-3 text-sm">Every row is checked first – nothing is saved until you import. Up to 1,000 rows.</p>
          <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required className="input mb-3" />
          <button className="btn btn-primary">Upload &amp; check</button>
        </form>
      </div>
      {job && (
        <div className="card mb-4" data-job={job.status_code}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="h2 mb-0">3. {results ? 'Results' : 'Check'} – {job.title}</h2>
            <Badge color="green">{ready} ready</Badge>{rows.length - ready > 0 && <Badge color="red">{rows.length - ready} with problems</Badge>}
            {results && <Badge color="blue">{results.filter((r) => r.ok).length} done</Badge>}
            <div className="ml-auto flex gap-2">
              <a className="btn btn-sm" href={`/api/bulk/${job.id}`}>{results ? 'Download results (numbers, logins, passwords)' : 'Download check report'}</a>
              {!results && ready > 0 && (
                <form action={runBulk.bind(null, kind, String(job.id))}><Back to={`${base}/bulk?job=${job.id}`} />
                  <ConfirmButton className="btn btn-primary btn-sm" message={`Import ${ready} ${stu ? 'student(s)' : 'staff member(s)'} now?${rows.length - ready ? ` ${rows.length - ready} row(s) with problems are skipped.` : ''}`}>Import {ready} ready row(s)</ConfirmButton></form>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-sm"><thead><tr><th>Row</th><th>Name</th><th>Status</th><th>{results ? (stu ? 'Student No.' : 'Staff No.') : 'Details'}</th><th>{results ? 'Message' : 'Problems'}</th></tr></thead>
              <tbody>{rows.map((r) => {
                const res = results?.find((x) => x.row === r.row);
                return (
                  <tr key={r.row} className={!r.ok || (res && !res.ok) ? 'bg-red-50' : ''} data-row={r.row}>
                    <td>{r.row}</td><td className="font-medium">{res?.personId ? <Link className="link" href={`${base}/${res.personId}`}>{r.name}</Link> : r.name}</td>
                    <td>{!r.ok ? <Badge color="red">Problem</Badge> : res ? (res.ok ? <Badge color="green">Done</Badge> : <Badge color="red">Failed</Badge>) : <Badge color="green">Ready</Badge>}</td>
                    <td className="text-xs">{res ? res.number ?? '' : [r.values.class_id ?? r.values.business_unit_id, r.values.section_id, r.values.hire_date].filter(Boolean).join(' · ')}</td>
                    <td className="text-xs">{res ? res.message : r.errors.join('; ')}</td>
                  </tr>);
              })}</tbody></table>
          </div>
          {results && <p className="muted mt-2">Temporary passwords are only in the results file – share them with the people and ask them to change them at the first login.</p>}
        </div>
      )}
      <div className="card">
        <h2 className="h2">Earlier uploads</h2>
        {recent.length ? <table className="tbl text-sm"><tbody>{recent.map((r) => (
          <tr key={r.id}><td><Link className="link" href={`${base}/bulk?job=${r.id}`}>{r.title}</Link></td><td>{fmtDateTime(r.creation_date)} · {r.created_by}</td>
            <td>{r.n} row(s) · {r.ok} ready{r.status_code === 'DONE' ? ` · ${r.done} imported` : ' · not imported yet'}</td></tr>))}</tbody></table> : <Empty>No uploads yet.</Empty>}
      </div>
    </div>
  );
}
