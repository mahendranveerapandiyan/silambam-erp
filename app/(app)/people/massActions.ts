'use server';
import { sql } from '@/lib/db';
import { requirePriv, can } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { selectedPeople, massAssignment, massTerminate, massNotify, massLogins, massPromote } from '@/lib/massActions';
import type { PersonKind } from '@/lib/people';

const base = (k: PersonKind) => (k === 'STUDENT' ? '/students' : '/staff');

/** Run a mass action on the ticked people; the outcome per person is kept (bulk_job) and shown. */
export async function runMass(kind: PersonKind, fd: FormData) {
  const u = await requirePriv(kind === 'STUDENT' ? 'CD_STUDENT_BULK_PRV' : 'CD_STAFF_BULK_PRV', 'WRITE');
  const ids = fd.getAll('ids').map(String);
  await act(backOf(fd, `${base(kind)}/mass`), async () => {
    const o = formObj(fd);
    const people = await selectedPeople(u, kind, ids);
    if (!people.length) throw new Error('Tick at least one person in the directory first');
    const actPriv = kind === 'STUDENT' ? 'CD_STUDENT_ACTION_PRV' : 'CD_STAFF_ACTION_PRV';
    let title = '', results;
    switch (o.mass_action) {
      case 'ASSIGNMENT': {
        if (!can(u, actPriv, 'WRITE')) throw new Error('You may not record assignment actions');
        if (!o.action_id || !o.effective_date) throw new Error('Choose the action and the effective date');
        const [a] = await sql`select f.name from action_f f where f.id = ${o.action_id} order by effective_start_date desc limit 1`;
        title = `${a?.name ?? 'Action'} from ${o.effective_date}`;
        results = await massAssignment(u, kind, people as any, o);
        break;
      }
      case 'PROMOTE': {
        if (kind !== 'STUDENT' || !can(u, actPriv, 'WRITE')) throw new Error('You may not record assignment actions');
        if (!o.promote_action_id || !o.promote_date) throw new Error('Choose the action and the effective date');
        const [a] = await sql`select f.name from action_f f where f.id = ${o.promote_action_id} order by effective_start_date desc limit 1`;
        title = `${a?.name ?? 'Promotion'} to the next grade from ${o.promote_date}`;
        results = await massPromote(u, people as any, { action_id: o.promote_action_id, effective_date: o.promote_date, academic_year_id: o.promote_year, action_reason_code: o.promote_reason, comments: o.promote_comments });
        break;
      }
      case 'TERMINATE':
        if (kind !== 'STAFF' || !can(u, 'CD_STAFF_ACTION_PRV', 'WRITE')) throw new Error('You may not terminate staff');
        if (!o.notification_date) throw new Error('Enter the notification date');
        if (o.rehire_eligible !== 'Y' && o.rehire_eligible !== 'N') throw new Error('Choose the rehire recommendation');
        title = `Termination notified ${o.notification_date}`;
        results = await massTerminate(u, people as any, o);
        break;
      case 'NOTIFY':
        title = `Message: ${o.title ?? ''}`;
        results = await massNotify(u, kind, people as any, o);
        break;
      case 'LOGINS':
        title = kind === 'STUDENT' ? 'Parent logins' : 'Staff logins';
        results = await massLogins(u, kind, people as any);
        break;
      default: throw new Error('Choose what to do');
    }
    const rows = people.map((p, i) => ({ row: i + 1, name: p.full_name, values: {}, ok: true, errors: [] }));
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: kind, job_type: 'MASS', title, status_code: 'DONE', rows: rows as any, results: results as any,
      created_by: u.username, created_by_user_id: u.id, finished_at: new Date() })} returning id`;
    const ok = results.filter((r) => r.ok).length;
    return { to: `${base(kind)}/mass?job=${j.id}`, msg: `${title}: done for ${ok} of ${results.length}.${ok < results.length ? ' See the list for the ones that failed.' : ''}` };
  });
}
