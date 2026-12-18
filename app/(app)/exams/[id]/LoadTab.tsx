import { sql, type Row } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { Back, Badge, Empty } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { uploadExamHistory, importExamHistory } from '../historyActions';
import type { HOutcome, HRow } from '@/lib/examHistory';

/** Exam › Load Results (Excel): old grade exam results – template → upload & check → import (and publish). */
export async function LoadTab({ exam, job: jobId }: { exam: Row; job: string | null }) {
  const id = String(exam.id);
  const back = `/exams/${id}?tab=load`;
  const [job] = jobId ? await sql`select * from bulk_job where id = ${jobId} and job_type = 'EXAM' and entity_key = ${`exam:${id}`}` : [];
  const rows = (job?.rows ?? []) as (HRow & { check?: HOutcome })[];
  const results = (job?.results ?? null) as HOutcome[] | null;
  const ready = rows.filter((r) => r.check?.ok).length;
  const recent = await sql`select id, title, status_code, creation_date, created_by, jsonb_array_length(rows) n from bulk_job where job_type = 'EXAM' and entity_key = ${`exam:${id}`} order by id desc limit 8`;
  if (exam.status_code === 'DRAFT') return <div className="card text-sm">Finish the exam setup first (grades, subjects and pass marks), then load the results here.</div>;
  return (
    <div className="space-y-4" data-load-results>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card">
          <h2 className="h2">1. Download the template</h2>
          <p className="mb-3 text-sm">For results of an exam held before (or outside) the system. One row per student: the grade they appeared for and the marks of each subject (AB = absent). For old records without marks, fill only the Result (and percentage / grade if known). Students are <b>not</b> promoted – their current grade stays.</p>
          <div className="flex flex-wrap gap-2"><a className="btn btn-primary" href={`/api/exams/${id}/history-template`} data-history-template>Empty template</a>
            <a className="btn" href={`/api/exams/${id}/history-template?students=1`}>Template with the students of the grades</a></div>
        </div>
        <form action={uploadExamHistory.bind(null, id)} className="card" data-history-upload>
          <Back to={back} />
          <h2 className="h2">2. Upload the filled-in sheet</h2>
          <p className="mb-3 text-sm">Every row is checked first – nothing is saved until you import.</p>
          <input type="file" name="file" accept=".xlsx" required className="input mb-3" />
          <button className="btn btn-primary">Upload &amp; check</button>
        </form>
      </div>
      {job && (
        <div className="card" data-history-job={job.status_code}>
          <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="h2 mb-0">3. {results ? 'Results' : 'Check'} – {job.title}</h2>
            <Badge color="green">{ready} ready</Badge>{rows.length - ready > 0 && <Badge color="red">{rows.length - ready} with problems</Badge>}
            {results && <Badge color="blue">{results.filter((r) => r.ok).length} saved</Badge>}</div>
          {!results && ready > 0 && (
            <form action={importExamHistory.bind(null, id, String(job.id))} className="mb-3 flex flex-wrap items-center gap-4 rounded bg-slate-50 p-3">
              <Back to={`${back}&job=${job.id}`} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="publish" value="Y" defaultChecked /> Publish them (show on the student pages and the portal)</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notify" value="Y" /> Notify students / parents</label>
              <ConfirmButton className="btn btn-primary" message={`Save ${ready} result(s)? No student is promoted.`}>Import {ready} result(s)</ConfirmButton>
            </form>
          )}
          <table className="tbl text-sm"><thead><tr><th>Row</th><th>Student</th><th>No.</th><th>Status</th><th>{results ? 'Saved' : 'Details / problems'}</th></tr></thead>
            <tbody>{rows.map((r) => { const res = results?.find((x) => x.row === r.row); const c = r.check; return (
              <tr key={r.row} className={!c?.ok || (res && !res.ok) ? 'bg-red-50' : ''} data-row={r.row}><td>{r.row}</td><td className="font-medium">{res?.name || c?.name || r.values.name}</td><td className="text-xs">{r.values.number}</td>
                <td>{!c?.ok ? <Badge color="red">Problem</Badge> : res ? (res.ok ? <Badge color="green">Saved</Badge> : <Badge color="red">Failed</Badge>) : <Badge color="green">Ready</Badge>}</td>
                <td className="text-xs">{res ? res.message : c?.message}</td></tr>); })}</tbody></table>
        </div>
      )}
      <div className="card"><h2 className="h2">Earlier uploads</h2>
        {recent.length ? <table className="tbl text-sm"><tbody>{recent.map((r) => <tr key={r.id}><td><a className="link" href={`${back}&job=${r.id}`}>{r.title}</a></td><td>{r.n} row(s)</td><td>{r.status_code === 'DONE' ? 'imported' : 'not imported'}</td><td>{fmtDateTime(r.creation_date)} · {r.created_by}</td></tr>)}</tbody></table> : <Empty>No uploads yet.</Empty>}</div>
    </div>
  );
}
