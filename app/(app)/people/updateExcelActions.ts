'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf } from '@/lib/util';
import { readUpdateUpload, runUpdateRows } from '@/lib/peopleUpdateExcel';
import type { Checked } from '@/lib/bulkPeople';
import type { PersonKind } from '@/lib/people';

const bulkPriv = (k: PersonKind) => (k === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV');
const page = (k: PersonKind) => (k === 'STUDENT' ? '/students/excel-update' : '/staff/excel-update');

/** Upload the changed sheet: every row is compared with the record and checked – nothing is saved. */
export async function uploadUpdateExcel(kind: PersonKind, fd: FormData) {
  const u = await requirePriv(bulkPriv(kind), 'WRITE');
  await act(backOf(fd, page(kind)), async () => {
    const f = fd.get('file');
    if (!(f instanceof File) || !f.size) throw new Error('Choose the changed Excel file');
    if (f.size > 5_000_000) throw new Error('The file is larger than 5 MB');
    const rows = await readUpdateUpload(u.enterpriseId, kind, Buffer.from(await f.arrayBuffer()));
    const { checked } = await runUpdateRows(u, kind, rows, true);
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: kind, job_type: 'UPDATE', title: f.name || 'Changes', rows: checked as any, created_by: u.username, created_by_user_id: u.id })} returning id`;
    const bad = checked.filter((c) => !c.ok).length;
    const changes = checked.filter((c) => c.ok && c.values._what).length;
    return { to: `${page(kind)}?job=${j.id}`, msg: `${rows.length} row(s) checked: ${changes} with changes ready${bad ? `, ${bad} with problems` : ''}, ${rows.length - changes - bad} unchanged. Nothing is saved until you import.` };
  });
}

/** Import: the rows with changes that passed run again for real, in file order. */
export async function importUpdateExcel(kind: PersonKind, jobId: string, fd: FormData) {
  const u = await requirePriv(bulkPriv(kind), 'WRITE');
  await act(backOf(fd, `${page(kind)}?job=${jobId}`), async () => {
    const [j] = await sql`update bulk_job set status_code = 'DONE', finished_at = now() where id = ${jobId} and enterprise_id = ${u.enterpriseId} and person_kind = ${kind}
      and job_type = 'UPDATE' and status_code = 'CHECKED' returning rows`;
    if (!j) throw new Error('This upload has already been imported (or was not found)');
    const rows = (j.rows as Checked[]).filter((r) => r.ok && r.values._what).map((r) => ({ row: r.row, values: r.values }));
    const { results } = await runUpdateRows(u, kind, rows, false);
    await sql`update bulk_job set results = ${results as any} where id = ${jobId}`;
    const done = results.filter((r) => r.ok).length;
    return { to: `${page(kind)}?job=${jobId}`, msg: `${done} record(s) changed${results.length - done ? `, ${results.length - done} failed` : ''}.` };
  });
}
