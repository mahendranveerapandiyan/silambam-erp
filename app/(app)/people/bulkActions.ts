'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf } from '@/lib/util';
import { readUpload, checkRows, importRows, type Checked } from '@/lib/bulkPeople';
import type { PersonKind } from '@/lib/people';

const bulkPriv = (k: PersonKind) => (k === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV');
const base = (k: PersonKind) => (k === 'STUDENT' ? '/students' : '/staff');

/** Step 2: upload the sheet – every row is checked (nothing is saved yet). */
export async function uploadBulk(kind: PersonKind, fd: FormData) {
  const u = await requirePriv(bulkPriv(kind), 'WRITE');
  await act(backOf(fd, `${base(kind)}/bulk`), async () => {
    const f = fd.get('file');
    if (!(f instanceof File) || !f.size) throw new Error('Choose the filled-in Excel file');
    if (f.size > 5_000_000) throw new Error('The file is larger than 5 MB');
    const rows = await readUpload(u.enterpriseId, kind, Buffer.from(await f.arrayBuffer()));
    const checked = await checkRows(u, kind, rows);
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: kind, job_type: 'UPLOAD', title: f.name || 'Upload', rows: checked as any, created_by: u.username, created_by_user_id: u.id })} returning id`;
    const ok = checked.filter((c) => c.ok).length;
    return { to: `${base(kind)}/bulk?job=${j.id}`, msg: `${rows.length} row(s) checked: ${ok} ready to import${ok < rows.length ? `, ${rows.length - ok} with problems (fix them in the sheet and upload again, or import the ready ones)` : ''}.` };
  });
}

/** Step 3: import the rows that passed. */
export async function runBulk(kind: PersonKind, jobId: string, fd: FormData) {
  const u = await requirePriv(bulkPriv(kind), 'WRITE');
  await act(backOf(fd, `${base(kind)}/bulk?job=${jobId}`), async () => {
    const [j] = await sql`update bulk_job set status_code = 'DONE', finished_at = now() where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = ${kind}
      and job_type = 'UPLOAD' and status_code = 'CHECKED' returning rows`;
    if (!j) throw new Error('This upload has already been imported (or was not found)');
    const results = await importRows(u, kind, j.rows as Checked[]);
    await sql`update bulk_job set results = ${results as any} where id = ${jobId}`;
    const done = results.filter((r) => r.ok).length;
    return { to: `${base(kind)}/bulk?job=${jobId}`, msg: `${done} ${kind === 'STUDENT' ? 'student(s) admitted' : 'staff member(s) hired'}${results.length - done ? `, ${results.length - done} failed` : ''}. Download the results for the numbers and logins.` };
  });
}
