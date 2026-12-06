import 'server-only';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import { actionByType, deletionBlockers } from './people';
import { dtChange, dtDeleteLatest } from './dt';
import { fmtDate } from './util';

/*
 * Students › Hire as Staff: the same person gets a staff record (Hire Staff with their person
 * number) and, in the same transaction, the student record is withdrawn from the hire date with
 * reason "Joined as staff". Undo removes the staff record and puts the student record back.
 */

/** Inside the hire: withdraw the student record from the hire date and remember the move. */
export async function moveStudentToStaff(tx: Tx, u: SessionUser, personId: string, date: string) {
  const [stu] = await tx`select a.id, a.assignment_number from assignment a where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`;
  if (!stu) throw new Error('This person has no student record');
  const [cur] = await tx`select af.effective_start_date, st.system_status_code from assignment_f af
    left join assignment_status_f st on st.id = af.assignment_status_id and ${date}::date between st.effective_start_date and st.effective_end_date
    where af.id = ${stu.id} and ${date}::date between af.effective_start_date and af.effective_end_date`;
  if (!cur) throw new Error(`The student record ${stu.assignment_number} is not effective on ${fmtDate(date)}`);
  if (cur.system_status_code === 'INACTIVE') throw new Error(`Student ${stu.assignment_number} is already withdrawn on ${fmtDate(date)}`);
  if (cur.effective_start_date >= date) throw new Error(`The student record changed on ${fmtDate(cur.effective_start_date)} – choose a hire date after that`);
  const [later] = await tx`select 1 from assignment_f where id = ${stu.id} and effective_start_date > ${date}`;
  if (later) throw new Error(`Student ${stu.assignment_number} has changes after ${fmtDate(date)} – undo them first`);
  const action = await actionByType(u.enterpriseId, 'STUDENT', 'TERMINATION', date);
  if (!action) throw new Error('No student Withdrawal (termination) action is configured');
  await dtChange(tx, 'assignment', stu.id, date, 'UPDATE', { action_id: action.id, action_reason_code: 'JOINED_STAFF', assignment_status_id: action.assignment_status_id, comments: 'Hired as staff' }, u.username);
  const [staff] = await tx`select id from assignment where person_id = ${personId} and assignment_type = 'STAFF'`;
  const users = (await tx`select distinct ua.id from user_account ua join user_role r on r.user_id = ua.id where ua.person_id = ${personId} and r.role_code in ('STAFF', 'INCHARGE', 'ACCOUNTANT')`).map((r) => r.id);
  await tx`insert into student_staff_move (enterprise_id, person_id, student_assignment_id, staff_assignment_id, move_date, staff_user_ids, created_by)
    values (${u.enterpriseId}, ${personId}, ${stu.id}, ${staff?.id ?? null}, ${date}, ${users}, ${u.username})`;
  return stu.assignment_number as string;
}

/** The move of a person still in place (for the buttons on both profiles). */
export async function activeMove(personId: string) {
  const [m] = await sql`select * from student_staff_move where person_id = ${personId} and status_code = 'ACTIVE' order by id desc limit 1`;
  return m ?? null;
}

/** Undo: the staff record (and its logins) go, the student record is active again. */
export async function undoStudentToStaff(u: SessionUser, personId: string) {
  const m = await activeMove(personId);
  if (!m) throw new Error('No hire as staff to undo for this person');
  const blockers = await deletionBlockers(personId, 'STAFF');
  if (blockers.length) throw new Error(`The staff record already has ${blockers.join(', ')} – it cannot be undone. Use a Termination action and Re-admission instead.`);
  return sql.begin(async (tx) => {
    const [staff] = await tx`select id, assignment_number from assignment where person_id = ${personId} and assignment_type = 'STAFF'`;
    if (staff) {
      await tx`delete from area_of_responsibility where person_id = ${personId} and person_category = 'STAFF'`;
      await tx`delete from fee_demand where assignment_id = ${staff.id}`;
      await tx`delete from assignment where id = ${staff.id}`;
    }
    // logins made for the staff record are switched off; a shared login only loses the staff roles
    if (m.staff_user_ids?.length) {
      await tx`delete from user_role where role_code in ('STAFF', 'INCHARGE', 'ACCOUNTANT') and user_id in ${tx(m.staff_user_ids)}`;
      await tx`update user_account ua set active_flag = 'N', last_updated_by = ${u.username}, last_update_date = now()
        where ua.id in ${tx(m.staff_user_ids)} and not exists (select 1 from user_role r where r.user_id = ua.id)`;
    }
    // the student record: remove the "Joined as staff" withdrawal
    const [last] = await tx`select effective_start_date, action_reason_code from assignment_f where id = ${m.student_assignment_id} order by effective_start_date desc limit 1`;
    if (last && last.effective_start_date === m.move_date && last.action_reason_code === 'JOINED_STAFF') await dtDeleteLatest(tx, 'assignment', String(m.student_assignment_id));
    else throw new Error('The student record has changed since the move – correct it on the student profile first');
    await tx`update student_staff_move set status_code = 'ROLLED_BACK', rolled_back_by = ${u.username}, rolled_back_at = now() where id = ${m.id}`;
    const [s] = await tx`select assignment_number from assignment where id = ${m.student_assignment_id}`;
    return { staffNumber: staff?.assignment_number as string | undefined, studentNumber: s?.assignment_number as string };
  });
}
