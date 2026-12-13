import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getEntity } from '@/lib/entities';
import type { SetupOutcome, SetupRow } from '@/lib/setupExcel';
import { fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { uploadSetupExcel, importSetupExcel } from '../../excelActions';

/** Setup › <records> › Excel: create, update and delete many records from a sheet. */
export default async function SetupExcel({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: SP }) {
  const { entity } = await params;
  const e = getEntity(entity);
  if (!e) notFound();
  const u = await requirePriv(e.priv, 'WRITE');
  const sp = await searchParams;
  const jobId = s(sp.job);
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = 'SETUP' and entity_key = ${entity}` : [];
  const rows = (job?.rows ?? []) as (SetupRow & { check?: SetupOutcome })[];
  const results = (job?.results ?? null) as SetupOutcome[] | null;
  const ready = rows.filter((r) => r.check?.ok).length;
  const recent = await sql`select id, title, status_code, creation_date, created_by, jsonb_array_length(rows) n from bulk_job
    where enterprise_id = ${u.enterpriseId} and person_kind = 'SETUP' and entity_key = ${entity} order by id desc limit 8`;
  const color: Record<string, string> = { CREATE: 'green', UPDATE: 'blue', DELETE: 'red' };
  return (
    <div className="max-w-6xl">
      <PageHeader title={`${e.plural} – Excel`} subtitle="Create, update and delete many records at once from an Excel sheet." actions={<Link href={`/setup/${entity}`} className="btn">Back to {e.plural}</Link>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <div className="card">
          <h2 className="h2">1. Download</h2>
          <p className="mb-3 text-sm">Put <b>Create</b>, <b>Update</b> or <b>Delete</b> in the Action column of each row to change; rows without an Action are left alone. On Update an empty cell keeps the current value and a dash (-) clears it. Columns follow Field Settings and additional fields.</p>
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-primary" href={`/api/setup-excel/${entity}?data=1`} data-download-current>With the current {e.plural.toLowerCase()}</a>
            <a className="btn" href={`/api/setup-excel/${entity}`} data-download-empty>Empty template</a>
          </div>
        </div>
        <form action={uploadSetupExcel.bind(null, entity)} className="card" data-upload>
          <Back to={`/setup/${entity}/excel`} />
          <h2 className="h2">2. Upload the sheet</h2>
          <p className="mb-3 text-sm">Every row is checked first – nothing is saved until you import. Rows run from top to bottom, so a row can use a record created above it.</p>
          <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required className="input mb-3" />
          <button className="btn btn-primary">Upload &amp; check</button>
        </form>
      </div>
      {job && (
        <div className="card mb-4" data-job={job.status_code}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="h2 mb-0">3. {results ? 'Results' : 'Check'} – {job.title}</h2>
            <Badge color="green">{ready} ready</Badge>{rows.length - ready > 0 && <Badge color="red">{rows.length - ready} with problems</Badge>}
            {results && <Badge color="blue">{results.filter((r) => r.ok).length} saved</Badge>}
            <div className="ml-auto flex gap-2">
              <a className="btn btn-sm" href={`/api/setup-excel/job/${job.id}`}>Download {results ? 'results' : 'check report'}</a>
              {!results && ready > 0 && (
                <form action={importSetupExcel.bind(null, entity, String(job.id))}><Back to={`/setup/${entity}/excel?job=${job.id}`} />
                  <ConfirmButton className="btn btn-primary btn-sm" message={`Save ${ready} row(s) now?${rows.length - ready ? ` ${rows.length - ready} row(s) with problems are skipped.` : ''}`}>Import {ready} ready row(s)</ConfirmButton></form>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-sm"><thead><tr><th>Row</th><th>Action</th><th>Code</th><th>Name</th><th>Status</th><th>Message</th></tr></thead>
              <tbody>{rows.map((r) => {
                const res = results?.find((x) => x.row === r.row);
                const o = res ?? r.check;
                return (
                  <tr key={r.row} className={o && !o.ok ? 'bg-red-50' : ''} data-row={r.row}>
                    <td>{r.row}</td><td><Badge color={color[r.action] ?? 'gray'}>{r.action}</Badge></td>
                    <td className="font-mono text-xs">{o?.id && r.action !== 'DELETE' ? <Link className="link" href={`/setup/${entity}/${o.id}`}>{o.code || r.code}</Link> : o?.code || r.code}</td>
                    <td>{r.name}</td>
                    <td>{!r.check?.ok ? <Badge color="red">Problem</Badge> : res ? (res.ok ? <Badge color="green">Saved</Badge> : <Badge color="red">Failed</Badge>) : <Badge color="green">Ready</Badge>}</td>
                    <td className="text-xs">{o?.message}</td>
                  </tr>);
              })}</tbody></table>
          </div>
        </div>
      )}
      <div className="card"><h2 className="h2">Earlier uploads</h2>
        {recent.length ? <table className="tbl text-sm"><tbody>{recent.map((r) => <tr key={r.id}><td><Link className="link" href={`/setup/${entity}/excel?job=${r.id}`}>{r.title}</Link></td><td>{r.n} row(s) · {r.status_code === 'DONE' ? 'imported' : 'not imported yet'}</td><td>{fmtDateTime(r.creation_date)} · {r.created_by}</td></tr>)}</tbody></table> : <Empty>No uploads yet.</Empty>}
      </div>
    </div>
  );
}
