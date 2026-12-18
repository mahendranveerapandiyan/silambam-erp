import Link from 'next/link';
import type { SessionUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import type { Checked, Result } from '@/lib/bulkPeople';
import type { PersonKind } from '@/lib/people';
import { fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, s } from '../ui';
import { ConfirmButton } from '../client';
import { uploadUpdateExcel, importUpdateExcel } from '@/app/(app)/people/updateExcelActions';

/** Students / Staff › Correct & Update (Excel): download the current data → change it → upload & check → import. */
export async function ExcelUpdate({ u, kind, sp }: { u: SessionUser; kind: PersonKind; sp: Record<string, any> }) {
  const stu = kind === 'STUDENT';
  const base = stu ? '/students' : '/staff';
  const here = `${base}/excel-update`;
  const jobId = s(sp.job);
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = ${kind} and job_type = 'UPDATE'` : [];
  const recent = await sql`select id, title, status_code, creation_date, created_by, jsonb_array_length(rows) n,
      (select count(*) from jsonb_array_elements(rows) x where (x->>'ok')::boolean and x->'values' ? '_what') ready,
      (select count(*) from jsonb_array_elements(coalesce(results, '[]'::jsonb)) x where (x->>'ok')::boolean) done
    from bulk_job where enterprise_id = ${u.enterpriseId} and person_kind = ${kind} and job_type = 'UPDATE' order by id desc limit 10`;
  const rows = (job?.rows ?? []) as Checked[];
  const results = (job?.results ?? null) as Result[] | null;
  const ready = rows.filter((r) => r.ok && r.values._what).length;
  const bad = rows.filter((r) => !r.ok).length;
  const ids = ([] as string[]).concat(sp.ids ?? []).filter((x) => /^\d+$/.test(x));
  const download = `/api/people-update?${new URLSearchParams([['kind', kind], ...ids.map((x) => ['ids', x])])}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={`Correct & Update from Excel – ${stu ? 'Students' : 'Staff'}`}
        subtitle={`Fix or change the details of existing ${stu ? 'students' : 'staff'} in Excel – personal details${stu ? ', parents' : ''}, assignment, and new assignment actions (${stu ? 'promotion, transfer, re-admission' : 'promotion, transfer, rehire'} …).`}
        actions={<><Link href={`${base}/bulk`} className="btn">Bulk Upload (new)</Link><Link href={base} className="btn">Back</Link></>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <div className="card">
          <h2 className="h2">1. Download the current data</h2>
          <p className="mb-2 text-sm">{ids.length ? `${ids.length} ticked ${stu ? 'student(s)' : 'staff member(s)'}` : `All active ${stu ? 'students you can see' : 'staff'}`} with their details as of today, one row each.</p>
          <ul className="mb-3 list-disc pl-5 text-sm">
            <li>Change the cells, then choose the <b>Change Type</b> on that row: <b>Correct</b> (fix a mistake, no history) or <b>Update</b> (a new version from the <b>Effective Date</b>, history kept).</li>
            <li>For a new assignment record pick an <b>Action</b> with Update – e.g. {stu ? 'Grade Promotion with the new grade, Transfer with the new class, Re-admission for a withdrawn student' : 'Promotion with the new grade / job, Transfer with the new branch, Rehire for a former staff member'}.</li>
            <li>An empty cell keeps the value; a single <b>-</b> clears it. Rows with no Change Type are left alone.</li>
          </ul>
          <a className="btn btn-primary" href={download} data-update-download>Download current data</a>
          {!ids.length && <p className="muted mt-2">To download only some people, tick them in the <Link className="link" href={base}>directory</Link> and choose <b>Mass action › Correct / update in Excel</b>.</p>}
        </div>
        <form action={uploadUpdateExcel.bind(null, kind)} className="card" data-update-upload>
          <Back to={here} />
          <h2 className="h2">2. Upload the changed sheet</h2>
          <p className="mb-3 text-sm">Each row is compared with the record and checked with the same rules as the {stu ? 'student' : 'staff'} page – nothing is saved until you import. Up to 1,000 rows.</p>
          <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required className="input mb-3" />
          <button className="btn btn-primary">Upload &amp; check</button>
        </form>
      </div>
      {job && (
        <div className="card mb-4" data-job={job.status_code}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="h2 mb-0">3. {results ? 'Results' : 'Check'} – {job.title}</h2>
            <Badge color="green">{ready} with changes</Badge>{bad > 0 && <Badge color="red">{bad} with problems</Badge>}<Badge color="gray">{rows.length - ready - bad} unchanged</Badge>
            {results && <Badge color="blue">{results.filter((r) => r.ok).length} saved</Badge>}
            <div className="ml-auto flex gap-2">
              <a className="btn btn-sm" href={`/api/bulk/${job.id}`}>{results ? 'Download results' : 'Download check report'}</a>
              {!results && ready > 0 && (
                <form action={importUpdateExcel.bind(null, kind, String(job.id))}><Back to={`${here}?job=${job.id}`} />
                  <ConfirmButton className="btn btn-primary btn-sm" message={`Save the changes of ${ready} row(s) now?${bad ? ` ${bad} row(s) with problems are skipped.` : ''}`}>Import {ready} change(s)</ConfirmButton></form>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-sm"><thead><tr><th>Row</th><th>Name</th><th>Number</th><th>Status</th><th>{results ? 'Message' : 'Changes / problems'}</th></tr></thead>
              <tbody>{rows.filter((r) => !r.ok || r.values._what || sp.all).map((r) => {
                const res = results?.find((x) => x.row === r.row);
                return (
                  <tr key={r.row} className={!r.ok || (res && !res.ok) ? 'bg-red-50' : ''} data-row={r.row}>
                    <td>{r.row}</td><td className="font-medium">{res?.personId ? <Link className="link" href={`${base}/${res.personId}`}>{r.name}</Link> : r.name}</td><td className="text-xs">{r.values.number}</td>
                    <td>{!r.ok ? <Badge color="red">Problem</Badge> : res ? (res.ok ? <Badge color="green">Saved</Badge> : <Badge color="red">Failed</Badge>) : r.values._what ? <Badge color="green">Ready</Badge> : <Badge color="gray">Unchanged</Badge>}</td>
                    <td className="text-xs">{res ? res.message : r.ok ? r.values._what ?? 'No change' : r.errors.join('; ')}</td>
                  </tr>);
              })}</tbody></table>
            {rows.length > ready + bad && !sp.all && <p className="muted mt-2">{rows.length - ready - bad} unchanged row(s) are not listed. <Link className="link" href={`${here}?job=${job.id}&all=1`}>Show all</Link></p>}
          </div>
        </div>
      )}
      <div className="card">
        <h2 className="h2">Earlier uploads</h2>
        {recent.length ? <table className="tbl text-sm"><tbody>{recent.map((r) => (
          <tr key={r.id}><td><Link className="link" href={`${here}?job=${r.id}`}>{r.title}</Link></td><td>{fmtDateTime(r.creation_date)} · {r.created_by}</td>
            <td>{r.n} row(s) · {r.ready} with changes{r.status_code === 'DONE' ? ` · ${r.done} saved` : ' · not imported yet'}</td></tr>))}</tbody></table> : <Empty>No uploads yet.</Empty>}
      </div>
    </div>
  );
}
