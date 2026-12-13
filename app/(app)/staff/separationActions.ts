'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';
import { readTerms, recordSeparation, updateSeparation, cancelSeparation, submitResignation, withdrawMyResignation } from '@/lib/separation';

/** Staff profile: change the probation & notice period. */
export async function saveTerms(personId: string, fd: FormData) {
  const u = await requirePriv('CD_STAFF_ACTION_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const [a] = await sql`select id, original_start_date from assignment where person_id = ${personId} and assignment_type = 'STAFF' and enterprise_id = ${u.enterpriseId}`;
    if (!a) throw new Error('No staff record found');
    const t = readTerms(formObj(fd), a.original_start_date);
    await sql`update assignment set ${sql(t)} where id = ${a.id}`;
    return { msg: 'Probation and notice period saved.' };
  });
}

/** Staff profile › Terminate: record a termination (or a resignation received on paper). */
export async function terminateStaff(personId: string, fd: FormData) {
  const u = await requirePriv('CD_STAFF_ACTION_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    await enforceRequired(u.enterpriseId, 'SEPARATION', fd);
    return { to: `/staff/${personId}`, msg: await recordSeparation(u, personId, formObj(fd), await parseAttributes(u.enterpriseId, 'SEPARATION', fd)) };
  });
}

export async function editSeparation(separationId: string, fd: FormData) {
  const u = await requirePriv('CD_STAFF_ACTION_PRV', 'WRITE');
  await act(backOf(fd), async () => ({ msg: await updateSeparation(u, separationId, formObj(fd)) }));
}

export async function rescindSeparation(separationId: string, fd: FormData) {
  const u = await requirePriv('CD_STAFF_ACTION_PRV', 'WRITE');
  await act(backOf(fd), async () => ({ msg: await cancelSeparation(u, separationId) }));
}

/** My Profile › Resignation. */
export async function resign(fd: FormData) {
  const u = await requirePriv('CD_RESIGNATION_PRV', 'WRITE');
  await act(backOf(fd, '/me/resignation'), async () => {
    await enforceRequired(u.enterpriseId, 'RESIGNATION', fd);
    return { to: '/me/resignation', msg: await submitResignation(u, formObj(fd), await parseAttributes(u.enterpriseId, 'SEPARATION', fd)) };
  });
}
export async function withdrawResignation(fd: FormData) {
  const u = await requirePriv('CD_RESIGNATION_PRV', 'WRITE');
  await act(backOf(fd, '/me/resignation'), async () => ({ msg: await withdrawMyResignation(u) }));
}
