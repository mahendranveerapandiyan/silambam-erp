'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { getEntity } from '@/lib/entities';
import { act, backOf } from '@/lib/util';
import { readSetupUpload, runSetupRows, type SetupOutcome, type SetupRow } from '@/lib/setupExcel';

/** Upload: every row is checked (all rolled back). */
export async function uploadSetupExcel(key: string, fd: FormData) {
  const e = getEntity(key)!;
  const u = await requirePriv(e.priv, 'WRITE');
  await act(backOf(fd, `/setup/${key}/excel`), async () => {
    const f = fd.get('file');
    if (!(f instanceof File) || !f.size) throw new Error('Choose the filled-in Excel file');
    if (f.size > 5_000_000) throw new Error('The file is larger than 5 MB');
    const rows = await readSetupUpload(u.enterpriseId, e, Buffer.from(await f.arrayBuffer()));
    const checked = await runSetupRows(u, e, rows, true);
    const stored = rows.map((r) => ({ ...r, check: checked.find((c) => c.row === r.row) }));
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: 'SETUP', entity_key: key, job_type: 'UPLOAD', title: f.name || 'Upload', rows: stored as any, created_by: u.username, created_by_user_id: u.id })} returning id`;
    const ok = checked.filter((c) => c.ok).length;
    return { to: `/setup/${key}/excel?job=${j.id}`, msg: `${rows.length} row(s) checked: ${ok} ready${ok < rows.length ? `, ${rows.length - ok} with problems` : ''}. Nothing is saved until you import.` };
  });
}

/** Import: the rows run again for real, in file order. */
export async function importSetupExcel(key: string, jobId: string, fd: FormData) {
  const e = getEntity(key)!;
  const u = await requirePriv(e.priv, 'WRITE');
  await act(backOf(fd, `/setup/${key}/excel?job=${jobId}`), async () => {
    const [j] = await sql`update bulk_job set status_code = 'DONE', finished_at = now() where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = 'SETUP'
      and entity_key = ${key} and status_code = 'CHECKED' returning rows`;
    if (!j) throw new Error('This upload has already been imported (or was not found)');
    const rows = (j.rows as (SetupRow & { check?: SetupOutcome })[]).filter((r) => r.check?.ok);
    const results = await runSetupRows(u, e, rows, false);
    await sql`update bulk_job set results = ${results as any} where id = ${jobId}`;
    const done = results.filter((r) => r.ok).length;
    return { to: `/setup/${key}/excel?job=${jobId}`, msg: `${done} row(s) saved${results.length - done ? `, ${results.length - done} failed` : ''}.` };
  });
}
