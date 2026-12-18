import 'server-only';
import { sql } from './db';
import type { SessionUser } from './auth';
import { dtChange } from './dt';
import { guard, assignmentVals } from './hire';
import { actionInfo, type PersonKind } from './people';
import { assertStudentEdit } from './controls';
import { studentChanged } from './notifications';
import { itemsWithStaff } from './itemRequests';
import { parseAttributes } from './fields';
import { enforceRequired } from './fieldRules';

/** The form names of an assignment's values (to start a mass change from the current values). */
const ASG_KEYS = ['legal_employer_id', 'business_unit_id', 'branch_id', 'location_id', 'department_id', 'job_id', 'position_id', 'manager_person_id', 'staff_grade_id',
  'employment_type_code', 'employment_category_code', 'payroll_status_code', 'person_type_id', 'class_id', 'section_id', 'academic_year_id', 'student_grade_id',
  'house_id', 'club_id', 'community_id', 'competition_category_code', 'fee_frequency_code', 'fee_type_code', 'fee_amount'];

/**
 * An assignment action (promotion, transfer, withdrawal …) for one person.
 * `keepCurrent`: values not given keep what the person has on the date (mass actions).
 * `dryRun`: every check is done, nothing is saved (Excel upload check).
 * `fd`: the form, for mandatory-field checks and additional fields (single-person form only).
 */
export async function applyAssignmentAction(u: SessionUser, kind: PersonKind, personId: string, o: Record<string, string | null>, opts: { fd?: FormData; keepCurrent?: boolean; dryRun?: boolean } = {}) {
  const date = o.effective_date;
  if (!date || !o.action_id) throw new Error('Action and effective date are required');
  await guard(u, kind, personId, date);
  await assertStudentEdit(u, kind, 'ASSIGNMENT');
  const action = await actionInfo(o.action_id, date);
  if (action.person_category !== kind) throw new Error('This action does not apply here');
  const [a] = await sql`select id from assignment where person_id = ${personId} and assignment_type = ${kind} and enterprise_id = ${u.enterpriseId}`;
  if (!a) throw new Error('No assignment found');
  const [cur] = await sql`select af.*, st.system_status_code from assignment_f af
    left join assignment_status_f st on st.id = af.assignment_status_id and ${date}::date between st.effective_start_date and st.effective_end_date
    where af.id = ${a.id} and ${date}::date between af.effective_start_date and af.effective_end_date`;
  if (!cur) throw new Error(`No assignment version is effective on ${date}`);
  const correcting = o.mode === 'CORRECT';
  const [first] = await sql`select min(effective_start_date) d from assignment_f where id = ${a.id}`;
  const firstVersion = cur.effective_start_date === first.d;
  if (correcting && firstVersion && action.action_type_code !== 'HIRE')
    throw new Error(`This is the ${kind === 'STUDENT' ? 'admission' : 'hire'} version – it can only be corrected with a ${kind === 'STUDENT' ? 'admission' : 'hire'} action.`);
  if (action.action_type_code === 'HIRE' && !(correcting && firstVersion)) throw new Error('Use Re-admission / Rehire for a person who already has a record.');
  if (action.action_type_code === 'REHIRE' && cur.system_status_code !== 'INACTIVE') throw new Error('Rehire / Re-admission is only for inactive records.');
  if (cur.system_status_code === 'INACTIVE' && action.action_type_code !== 'REHIRE' && !correcting) throw new Error('This record is inactive. Use Re-admission / Rehire first.');
  const terminating = action.action_type_code === 'TERMINATION';
  if (terminating && kind === 'STAFF') {
    const out = await itemsWithStaff(personId);
    if (out.length) throw new Error(`Items are still with this staff member: ${out.map((r) => `${r.request_number} (${r.items})`).join('; ')}. Record their surrender on the Item Desk first.`);
  }
  let input = o;
  if (opts.keepCurrent) {
    const now: Record<string, string | null> = {};
    for (const k of ASG_KEYS) now[k] = cur[k] === null || cur[k] === undefined ? null : String(cur[k]);
    const given = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== ''));
    // values that follow from a changed one are worked out again, not kept
    if (given.class_section || given.class_id) for (const k of ['class_id', 'section_id', 'branch_id', 'business_unit_id', 'legal_employer_id']) delete now[k];
    if (given.branch_id && kind === 'STAFF') { delete now.business_unit_id; delete now.legal_employer_id; }
    if (given.business_unit_id && kind === 'STAFF') { delete now.branch_id; delete now.legal_employer_id; }
    if (given.position_id) for (const k of ['business_unit_id', 'department_id', 'job_id', 'staff_grade_id', 'employment_type_code']) if (!given[k]) delete now[k];
    input = { ...now, ...given };
  }
  if (!terminating && opts.fd) await enforceRequired(u.enterpriseId, `${kind}_ASSIGNMENT`, opts.fd, { skip: ['pb_value', 'nt_value', 'fee_amount'] });
  const vals: Record<string, any> = terminating ? {} : await assignmentVals(u, kind, input, date, personId);
  if (!terminating) vals.attributes = opts.fd ? await parseAttributes(u.enterpriseId, `${kind}_ASSIGNMENT`, opts.fd, cur.attributes ?? {}) : cur.attributes ?? {};
  if (opts.dryRun) return { action, cur, correcting, msg: 'checked' };
  await sql.begin((tx) =>
    dtChange(tx, 'assignment', a.id, date, correcting ? 'CORRECT' : 'UPDATE', {
      ...vals,
      action_id: action.id,
      action_reason_code: o.action_reason_code,
      assignment_status_id: o.assignment_status_id ?? action.assignment_status_id ?? cur.assignment_status_id,
      comments: o.comments,
    }, u.username),
  );
  if (terminating && kind === 'STAFF') await sql`update class_incharge set end_date = ${date} where person_id = ${personId} and end_date > ${date}`;
  if (kind === 'STUDENT') await studentChanged(u, personId, 'ASSIGNMENT', `${action.name} ${correcting ? 'corrected' : 'recorded'} effective ${date}`);
  return { action, cur, correcting, msg: correcting ? `The ${action.name} record from ${cur.effective_start_date} has been corrected.` : `${action.name} has been recorded effective ${date}.` };
}
