import 'server-only';
import { sql } from './db';

/** The signature for a student's receipt: their class's on the payment date, else their branch's. */
export async function receiptSignature(personId: string, date: string) {
  const [s] = await sql`
    select rs.id, rs.signer_name, rs.signer_title, rs.class_id is not null class_level
    from assignment a
    join lateral (select * from assignment_f x where x.id = a.id
      order by (${date}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) af on true
    join receipt_signature rs on rs.class_id = af.class_id or rs.branch_id = af.branch_id
    where a.person_id = ${personId} and a.assignment_type = 'STUDENT'
    order by (rs.class_id is not null) desc limit 1`;
  return s ?? null;
}

/** Which students a portal login may see (own record and linked children). */
export async function portalStudentIds(u: { id: string; roles: string[]; personId?: string | number | null }) {
  return [
    ...(u.roles.includes('STUDENT') && u.personId ? [String(u.personId)] : []),
    ...(await sql`select person_id from user_student_access where user_id = ${u.id}`).map((r) => String(r.person_id)),
  ];
}
