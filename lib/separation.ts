import 'server-only';
import { sql, type Tx, type Row } from './db';
import type { SessionUser } from './auth';
import { actionByType } from './people';
import { dtChange, dtCorrectVersion, dtDeleteLatest } from './dt';
import { addDays, addMonths, fmtDate, todayISO } from './util';
import { submitRequest, withdrawRequest } from './approvals';

/*
 * Probation & notice period (on the staff record) and separations:
 *  - Resignation: the employee submits it from My Profile; it follows Approval Rules › Staff
 *    Resignation (deactivate the rule to accept resignations without approval).
 *  - Termination: an administrator records it on the staff profile.
 * Once accepted, a Termination action is recorded on the assignment effective the day after the
 * last working date, so the person stays active up to and including the last working date.
 */

export type Unit = 'DAYS' | 'MONTHS';
export const UNIT_LABEL: Record<string, string> = { DAYS: 'day(s)', MONTHS: 'month(s)' };

/** The last day of a period that starts on `start` (inclusive): 30 days from 01-Dec → 30-Dec; 6 months from 01-Jun → 30-Nov. */
export function periodEnd(start: string, value: number | null | undefined, unit: string | null | undefined) {
  if (!start || !value || value <= 0) return null;
  return unit === 'MONTHS' ? addDays(addMonths(start, value), -1) : addDays(start, value - 1);
}
export const periodLabel = (value: number | null | undefined, unit: string | null | undefined) => (value ? `${value} ${UNIT_LABEL[unit ?? 'DAYS'] ?? unit}` : null);

/** Probation / notice values from a form (pb_value, pb_unit, pb_end, nt_value, nt_unit). */
export function readTerms(o: Record<string, string | null>, start: string) {
  const int = (v: string | null | undefined, what: string) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 3650) throw new Error(`${what} must be a whole number of days or months`);
    return n || null;
  };
  const unit = (v: string | null | undefined) => (v === 'MONTHS' ? 'MONTHS' : 'DAYS');
  const pv = int(o.pb_value, 'Probation period'), nv = int(o.nt_value, 'Notice period');
  const pu = unit(o.pb_unit), nu = unit(o.nt_unit);
  const end = o.pb_end || periodEnd(start, pv, pu);
  if (end && end < start) throw new Error('The probation end date cannot be before the hire date');
  return { probation_period: pv, probation_unit: pv ? pu : null, probation_end_date: pv || o.pb_end ? end : null, notice_period: nv, notice_unit: nv ? nu : null };
}

/** Pending, or accepted and not followed by a rehire. */
const live = (tx: Tx) => tx`(s.status_code = 'PENDING' or (s.status_code = 'APPROVED' and not exists (select 1 from assignment_f f where f.id = s.assignment_id and f.effective_start_date > s.action_date)))`;

/** The open (pending or accepted) separation of a person, if any. */
export async function openSeparation(personId: string) {
  const [r] = await sql`select s.*, r.status_code request_status from staff_separation s left join approval_request r on r.id = s.approval_request_id
    where s.person_id = ${personId} and ${live(sql)} order by s.id desc limit 1`;
  return r ?? null;
}
/** The latest accepted separation (for the rehire recommendation). */
export async function lastSeparation(personId: string) {
  const [r] = await sql`select * from staff_separation where person_id = ${personId} and status_code = 'APPROVED' order by last_working_date desc, id desc limit 1`;
  return r ?? null;
}
export async function separationsOf(personId: string) {
  return sql`select * from staff_separation where person_id = ${personId} order by id desc`;
}

async function staffAssignment(tx: Tx, personId: string) {
  const [a] = await tx`select * from assignment where person_id = ${personId} and assignment_type = 'STAFF'`;
  if (!a) throw new Error('No staff record found');
  return a;
}

/** The staff record must be active on the date. */
async function assertActiveOn(tx: Tx, assignmentId: string, date: string) {
  const [c] = await tx`select st.system_status_code from assignment_f af
    join assignment_status_f st on st.id = af.assignment_status_id and ${date}::date between st.effective_start_date and st.effective_end_date
    where af.id = ${assignmentId} and ${date}::date between af.effective_start_date and af.effective_end_date`;
  if (!c) throw new Error(`The staff record is not effective on ${fmtDate(date)}`);
  if (c.system_status_code === 'INACTIVE') throw new Error(`The staff record is already inactive on ${fmtDate(date)}`);
}

/** Common checks of the dates and notice inputs. */
function readDates(o: Record<string, string | null>, a: Row) {
  const notification = o.notification_date;
  const lwd = o.last_working_date;
  if (!notification) throw new Error('Enter the notification date');
  if (!lwd) throw new Error('Enter the last working date');
  if (notification < a.original_start_date) throw new Error(`The notification date is before the hire date (${fmtDate(a.original_start_date)})`);
  if (lwd < notification) throw new Error('The last working date cannot be before the notification date');
  const nv = o.nt_value ? Number(o.nt_value) : null;
  if (nv !== null && !(Number.isInteger(nv) && nv >= 0 && nv <= 3650)) throw new Error('The notice period must be a whole number');
  const nu = o.nt_unit === 'MONTHS' ? 'MONTHS' : 'DAYS';
  return { notification, lwd, nv: nv || null, nu: nv ? nu : null, calc: periodEnd(notification, nv, nu) };
}

/**
 * Record the Termination action effective the day after the last working date and end the
 * class incharge assignments on the last working date.
 */
async function applySeparation(tx: Tx, s: Row, actor: string) {
  const a = await staffAssignment(tx, String(s.person_id));
  const eff = addDays(String(s.last_working_date), 1);
  await assertActiveOn(tx, a.id, s.last_working_date);
  const [later] = await tx`select effective_start_date from assignment_f where id = ${a.id} and effective_start_date > ${eff} order by 1 limit 1`;
  if (later) throw new Error(`The staff record has a change dated ${fmtDate(later.effective_start_date)}, after the last working date. Remove it first.`);
  const action = await actionByType(String(s.enterprise_id), 'STAFF', 'TERMINATION', eff);
  if (!action) throw new Error('No staff Termination action is configured (Configuration › Actions)');
  const reason = s.reason_code ?? (s.separation_type === 'RESIGNATION' ? 'RESIGNATION' : null);
  await dtChange(tx, 'assignment', a.id, eff, 'UPDATE', {
    action_id: action.id, action_reason_code: reason, assignment_status_id: action.assignment_status_id,
    comments: `${s.separation_type === 'RESIGNATION' ? 'Resignation' : 'Termination'} – last working date ${fmtDate(s.last_working_date)}${s.comments ? `. ${s.comments}` : ''}`,
  }, actor);
  await tx`update class_incharge set end_date = ${s.last_working_date} where person_id = ${s.person_id} and end_date > ${s.last_working_date}`;
  await tx`update staff_separation set status_code = 'APPROVED', action_date = ${eff}, decided_by = ${actor}, decided_at = now(), last_update_date = now() where id = ${s.id}`;
}

const nameOf = async (tx: Tx, personId: string) =>
  (await tx`select trim(concat_ws(' ', first_name, last_name)) n from person_f where id = ${personId} order by effective_start_date desc limit 1`)[0]?.n ?? 'Staff';

/** Employee: submit my resignation (approval per Approval Rules › Staff Resignation). */
export async function submitResignation(u: SessionUser, o: Record<string, string | null>, attributes: Record<string, unknown> = {}) {
  if (!u.personId) throw new Error('Your login is not linked to a staff record');
  const personId = String(u.personId);
  const today = todayISO();
  return sql.begin(async (tx) => {
    const a = await staffAssignment(tx, personId);
    await assertActiveOn(tx, a.id, today);
    const [open] = await tx`select s.id from staff_separation s where s.person_id = ${personId} and ${live(tx)} for update of s`;
    if (open) throw new Error('You already have a resignation / separation on record. Withdraw it first to submit a new one.');
    // the notice period is the one on the staff record; only the last working date can be asked for
    const d = readDates({ ...o, notification_date: today, nt_value: a.notice_period ? String(a.notice_period) : null, nt_unit: a.notice_unit }, a);
    if (!o.reason_code) throw new Error('Choose the reason');
    const [s] = await tx`insert into staff_separation ${tx({
      enterprise_id: u.enterpriseId, person_id: personId, assignment_id: a.id, separation_type: 'RESIGNATION', notification_date: d.notification,
      notice_period: d.nv, notice_unit: d.nu, calculated_lwd: d.calc, last_working_date: d.lwd, reason_code: o.reason_code, comments: o.comments, attributes: attributes as any,
      created_by: u.username, last_updated_by: u.username,
    })} returning *`;
    const [af] = await tx`select * from assignment_f where id = ${a.id} and ${today}::date between effective_start_date and effective_end_date`;
    const name = await nameOf(tx, personId);
    const req = await submitRequest(tx, u, {
      process: 'RESIGNATION', title: `Resignation – ${name} (${a.assignment_number})`,
      summary: `Last working date ${fmtDate(d.lwd)}${d.calc && d.calc !== d.lwd ? ` (notice period ends ${fmtDate(d.calc)})` : ''}${o.comments ? ` · ${o.comments}` : ''}`,
      refTable: 'staff_separation', refId: String(s.id), payload: { separationId: String(s.id), personId },
      facts: { BUSINESS_UNIT: af?.business_unit_id, BRANCH: af?.branch_id, DEPARTMENT: af?.department_id, JOB: af?.job_id, EMPLOYMENT_TYPE: af?.employment_type_code },
    });
    if (req) {
      await tx`update staff_separation set approval_request_id = ${req.id} where id = ${s.id}`;
      if (req.status === 'APPROVED') return `Your resignation has been accepted. Your last working date is ${fmtDate(d.lwd)}.`;
      return `Your resignation has been submitted for approval. Last working date asked for: ${fmtDate(d.lwd)}.`;
    }
    await applySeparation(tx, s, u.username); // the approval rule is turned off: accepted straight away
    return `Your resignation has been accepted. Your last working date is ${fmtDate(d.lwd)}.`;
  });
}

/** Approval handler pieces (lib/approvalHandlers). */
export async function approveSeparation(tx: Tx, separationId: string, actor: string) {
  const [s] = await tx`select * from staff_separation where id = ${separationId} for update`;
  if (!s) throw new Error('The resignation no longer exists');
  if (s.status_code !== 'PENDING') throw new Error(`The resignation is already ${String(s.status_code).toLowerCase()}`);
  await applySeparation(tx, s, actor);
  return s;
}
export async function closeSeparation(tx: Tx, separationId: string, status: 'REJECTED' | 'WITHDRAWN', actor: string) {
  await tx`update staff_separation set status_code = ${status}, decided_by = ${actor}, decided_at = now(), last_update_date = now() where id = ${separationId} and status_code = 'PENDING'`;
}

/** Administrator: record a termination (or a resignation received on paper) – takes effect at once. */
export async function recordSeparation(u: SessionUser, personId: string, o: Record<string, string | null>, attributes: Record<string, unknown> = {}) {
  return sql.begin(async (tx) => {
    const a = await staffAssignment(tx, personId);
    const [open] = await tx`select s.id from staff_separation s where s.person_id = ${personId} and ${live(tx)} for update of s`;
    if (open) throw new Error('A resignation / separation is already on record for this staff member. Update or cancel it instead.');
    const d = readDates(o, a);
    if (o.rehire_eligible !== 'Y' && o.rehire_eligible !== 'N') throw new Error('Choose the rehire recommendation (Yes or No)');
    const type = o.separation_type === 'RESIGNATION' ? 'RESIGNATION' : 'TERMINATION';
    const [s] = await tx`insert into staff_separation ${tx({
      enterprise_id: u.enterpriseId, person_id: personId, assignment_id: a.id, separation_type: type, notification_date: d.notification,
      notice_period: d.nv, notice_unit: d.nu, calculated_lwd: d.calc, last_working_date: d.lwd, reason_code: o.reason_code ?? (type === 'RESIGNATION' ? 'RESIGNATION' : null),
      rehire_eligible: o.rehire_eligible, comments: o.comments, attributes: attributes as any, created_by: u.username, last_updated_by: u.username,
    })} returning *`;
    await applySeparation(tx, s, u.username);
    const name = await nameOf(tx, personId);
    return `${type === 'RESIGNATION' ? 'Resignation' : 'Termination'} of ${name} recorded. Last working date ${fmtDate(d.lwd)}; inactive from ${fmtDate(addDays(d.lwd, 1))}.`;
  });
}

/** Administrator: change the last working date, rehire recommendation, reason or comments. */
export async function updateSeparation(u: SessionUser, separationId: string, o: Record<string, string | null>) {
  return sql.begin(async (tx) => {
    const [s] = await tx`select * from staff_separation where id = ${separationId} and enterprise_id = ${u.enterpriseId} for update`;
    if (!s || !['PENDING', 'APPROVED'].includes(s.status_code)) throw new Error('This separation can no longer be changed');
    const lwd = o.last_working_date || s.last_working_date;
    if (lwd < s.notification_date) throw new Error('The last working date cannot be before the notification date');
    const rehire = o.rehire_eligible === 'Y' || o.rehire_eligible === 'N' ? o.rehire_eligible : s.rehire_eligible;
    if (s.status_code === 'APPROVED' && lwd !== s.last_working_date) {
      const eff = addDays(lwd, 1);
      const [later] = await tx`select effective_start_date from assignment_f where id = ${s.assignment_id} and effective_start_date > ${s.action_date} order by 1 limit 1`;
      if (later) throw new Error(`The staff record has a change dated ${fmtDate(later.effective_start_date)} after the termination. Remove it first.`);
      const [prev] = await tx`select effective_start_date from assignment_f where id = ${s.assignment_id} and effective_start_date < ${s.action_date} order by 1 desc limit 1`;
      if (!prev || eff <= prev.effective_start_date) throw new Error(`The last working date must be after ${fmtDate(prev?.effective_start_date ?? s.notification_date)} (the previous change on the staff record)`);
      await dtCorrectVersion(tx, 'assignment', s.assignment_id, s.action_date, eff, {}, u.username);
      await tx`update class_incharge set end_date = ${lwd} where person_id = ${s.person_id} and end_date = ${s.last_working_date}`;
      await tx`update staff_separation set action_date = ${eff} where id = ${s.id}`;
    }
    await tx`update staff_separation set ${tx({ last_working_date: lwd, rehire_eligible: rehire, reason_code: o.reason_code ?? s.reason_code, comments: o.comments ?? s.comments,
      last_updated_by: u.username, last_update_date: new Date() })} where id = ${s.id}`;
    return `The separation has been updated. Last working date ${fmtDate(lwd)}.`;
  });
}

/** Administrator: cancel (rescind) a separation – the staff record is active again. */
export async function cancelSeparation(u: SessionUser, separationId: string) {
  const [s] = await sql`select * from staff_separation where id = ${separationId} and enterprise_id = ${u.enterpriseId}`;
  if (!s || !['PENDING', 'APPROVED'].includes(s.status_code)) throw new Error('This separation is already closed');
  if (s.status_code === 'PENDING') {
    if (s.approval_request_id) await withdrawRequest(u, String(s.approval_request_id), 'Cancelled from the staff profile', true);
    else await sql`update staff_separation set status_code = 'WITHDRAWN', decided_by = ${u.username}, decided_at = now() where id = ${s.id}`;
    return 'The pending resignation has been withdrawn.';
  }
  await sql.begin(async (tx) => {
    const [latest] = await tx`select effective_start_date from assignment_f where id = ${s.assignment_id} order by effective_start_date desc limit 1`;
    if (!latest || latest.effective_start_date !== s.action_date) throw new Error('The staff record has changes after the termination (e.g. a rehire). Undo those first.');
    await dtDeleteLatest(tx, 'assignment', s.assignment_id);
    await tx`update class_incharge set end_date = date '4712-12-31' where person_id = ${s.person_id} and end_date = ${s.last_working_date}`;
    await tx`update staff_separation set status_code = 'CANCELLED', decided_by = ${u.username}, decided_at = now(), last_update_date = now() where id = ${s.id}`;
  });
  return `The ${s.separation_type === 'RESIGNATION' ? 'resignation' : 'termination'} has been cancelled – the staff record is active again.`;
}

/** Employee: withdraw my own pending resignation. */
export async function withdrawMyResignation(u: SessionUser) {
  const [s] = await sql`select * from staff_separation where person_id = ${u.personId} and status_code = 'PENDING' order by id desc limit 1`;
  if (!s) throw new Error('You have no pending resignation');
  if (s.approval_request_id) await withdrawRequest(u, String(s.approval_request_id), 'Withdrawn by the employee', false);
  else await sql`update staff_separation set status_code = 'WITHDRAWN', decided_by = ${u.username}, decided_at = now() where id = ${s.id}`;
  return 'Your resignation has been withdrawn.';
}

/** Reasons for leaving: Action Reasons under Termination, for staff (or both). */
export async function leavingReasons(asOf: string) {
  const rows = await sql`select lookup_code, meaning from lookup_value where lookup_type = 'ACTION_REASON' and enabled_flag = 'Y'
    and ${asOf}::date between start_date and end_date and (parent_code = 'TERMINATION' or lookup_code = 'OTHER') and coalesce(tag, 'STAFF') = 'STAFF'
    order by display_seq, meaning`;
  return rows.map((r) => ({ value: r.lookup_code as string, label: r.meaning as string }));
}
