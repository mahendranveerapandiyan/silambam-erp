import 'server-only';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import { addDemand } from './fees';
import { notify } from './notifications';
import { addDays, fmtDate, money, todayISO } from './util';

/** The competition fee of a category for a student (a fee demand linked to the entry). */
export async function feeFor(tx: typeof sql | Tx, u: SessionUser, c: Record<string, any>, k: Record<string, any>, personId: string, entryId: string) {
  const amount = k.fee === null || k.fee === undefined ? null : Number(k.fee);
  if (!amount || amount <= 0) return null;
  const [a] = await tx`select a.id, af.academic_year_id, af.business_unit_id from assignment a join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STUDENT' order by a.id desc limit 1`;
  const due = c.fee_due_date ?? (addDays(c.start_date, -3) < todayISO() ? todayISO() : addDays(c.start_date, -3));
  const did = await addDemand(tx as any, { enterpriseId: u.enterpriseId, personId, feeType: 'COMPETITION', description: `${c.name} – ${k.name}`, amount, dueDate: due, by: u.username,
    sourceType: 'COMPETITION', sourceId: String(c.id), ayId: a?.academic_year_id ?? null, buId: a?.business_unit_id ?? null, assignmentId: a?.id ?? null });
  await tx`update cmp_entry set fee_demand_id = ${did} where id = ${entryId}`;
  return amount;
}

/** Tell the student / parents about a registration. */
export async function notifyRegistered(u: SessionUser, c: Record<string, any>, k: Record<string, any>, personId: string, name: string) {
  const users = (await sql`select id from user_account where person_id = ${personId} and active_flag = 'Y' union select a.user_id from user_student_access a join user_account ua on ua.id = a.user_id and ua.active_flag = 'Y' where a.person_id = ${personId}`).map((x) => String(x.id));
  await notify(sql, u.enterpriseId, users, { category: 'INFO', code: 'CMP_REGISTERED', vars: { person_id: personId, student_name: name, competition_name: c.name, category: k.name, start_date: fmtDate(c.start_date), venue: c.venue, fee: k.fee ? money(k.fee) : 'none', sport: c.sport_name }, link: '/portal', actor: u.displayName });
}
