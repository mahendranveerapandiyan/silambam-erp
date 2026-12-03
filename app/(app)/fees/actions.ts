'use server';
import { redirect } from 'next/navigation';
import { imageToPng, signatureToPng } from '@/lib/images';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { act, backOf, formObj, fileToBytes, todayISO } from '@/lib/util';
import { assertStudentAccess } from '@/lib/scope';
import { assertFinanceOpen } from '@/lib/financeLock';
import { generateStudentFees, recordPayment, addDemand, clearStudentFeeAmounts } from '@/lib/fees';
import { submitRequest } from '@/lib/approvals';
import { feeExceptionFacts } from '@/lib/approvalFacts';

const FREQS = ['MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'ONE_TIME'];

// ------------------------------------------------------------ structures
export async function saveStructure(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_FEE_STRUCTURE_PRV', 'WRITE');
  await act(backOf(fd, '/fees/structures'), async () => {
    const o = formObj(fd);
    if (!o.academic_year_id || !o.fee_type_code || !o.name) throw new Error('Academic year, fee type and name are required');
    const amounts = FREQS.map((f) => [f, o[`amt_${f}`]] as const).filter(([, v]) => v !== null && v !== undefined);
    if (!amounts.length) throw new Error('Enter at least one amount');
    if (amounts.some(([f]) => f === 'ONE_TIME') && amounts.length > 1) throw new Error('A one-time fee cannot also have recurring amounts');
    // a section decides its class; a class its branch; a branch its business unit (filled in when left empty, refused when they disagree)
    const [ay] = await sql`select start_date, end_date from academic_year where id = ${o.academic_year_id} and enterprise_id = ${u.enterpriseId}`;
    if (!ay) throw new Error('Academic year not found');
    const on = ay.start_date;
    const up = async (table: string, col: string, id: string) => {
      const [r] = await sql`select ${sql(col)} v from ${sql(table + '_f')} where id = ${id} order by (${on}::date between effective_start_date and effective_end_date) desc, effective_start_date desc limit 1`;
      return r?.v ? String(r.v) : null;
    };
    const fill = (field: string, value: string | null, what: string) => {
      if (!value) return;
      if (o[field] && String(o[field]) !== value) throw new Error(`The chosen ${what} does not match – leave it empty or pick the matching one.`);
      o[field] = value;
    };
    if (o.section_id) fill('class_id', await up('section', 'class_id', o.section_id), 'class (for the section)');
    if (o.class_id) fill('branch_id', await up('class', 'branch_id', o.class_id), 'branch (for the class)');
    if (o.branch_id) fill('business_unit_id', await up('branch', 'business_unit_id', o.branch_id), 'business unit (for the branch)');
    // individual student: by student number
    let personId: string | null = null;
    if (o.student_number) {
      const [st] = await sql`select person_id from assignment where enterprise_id = ${u.enterpriseId} and assignment_type = 'STUDENT' and upper(assignment_number) = upper(${o.student_number})`;
      if (!st) throw new Error(`No student with number ${o.student_number}`);
      personId = String(st.person_id);
    }
    const v = {
      academic_year_id: o.academic_year_id, fee_type_code: o.fee_type_code, name: o.name, description: o.description,
      business_unit_id: o.business_unit_id, branch_id: o.branch_id, class_id: o.class_id, section_id: o.section_id, person_id: personId,
      student_grade_id: o.student_grade_id, active_flag: o.active_flag === 'N' ? 'N' : 'Y',
    };
    let sid = id;
    await sql.begin(async (tx) => {
      if (sid) await tx`update fee_structure set ${tx({ ...v, last_updated_by: u.username, last_update_date: new Date() })} where id = ${sid} and enterprise_id = ${u.enterpriseId}`;
      else sid = (await tx`insert into fee_structure ${tx({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })} returning id`)[0].id;
      await tx`delete from fee_structure_amount where fee_structure_id = ${sid}`;
      for (const [f, a] of amounts) {
        if (Number.isNaN(Number(a)) || Number(a) < 0) throw new Error(`Invalid amount for ${f}`);
        await tx`insert into fee_structure_amount values (${sid}, ${f}, ${Number(a)})`;
      }
    });
    return { to: `/fees/structures?ay=${o.academic_year_id}`, msg: `${o.name} fee structure has been ${id ? 'updated' : 'created'}.` };
  });
}

/** Delete a fee structure that has not been used – no fee lines were generated from it. */
export async function deleteStructure(id: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_STRUCTURE_PRV', 'WRITE');
  await act(backOf(fd, '/fees/structures'), async () => {
    const [fs] = await sql`select name, academic_year_id from fee_structure where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!fs) throw new Error('Fee structure not found');
    const [n] = await sql`select count(*)::int n from fee_demand where fee_structure_id = ${id}`;
    if (n.n > 0) throw new Error(`${fs.name} cannot be deleted: ${n.n} fee line(s) were generated from it. Roll them back first (Fees › Generate Fees) or set it inactive.`);
    await sql.begin(async (tx) => {
      // copies made for a later year stay; they just forget where they came from
      await tx`update fee_structure set copied_from_id = null where copied_from_id = ${id}`;
      await tx`delete from fee_structure where id = ${id}`;
    });
    return { to: `/fees/structures?ay=${fs.academic_year_id}`, msg: `${fs.name} fee structure has been deleted.` };
  });
}

export async function copyStructures(fd: FormData) {
  const u = await requirePriv('CD_FEE_STRUCTURE_PRV', 'WRITE');
  await act(backOf(fd, '/fees/structures'), async () => {
    const o = formObj(fd);
    if (!o.from_ay || !o.to_ay || o.from_ay === o.to_ay) throw new Error('Choose two different academic years');
    const pct = Number(o.increase_pct || 0);
    const round = Number(o.round_to || 1) || 1;
    let n = 0;
    await sql.begin(async (tx) => {
      const src = await tx`select * from fee_structure where enterprise_id = ${u.enterpriseId} and academic_year_id = ${o.from_ay} and active_flag = 'Y'`;
      for (const s of src) {
        const [dup] = await tx`select 1 from fee_structure where academic_year_id = ${o.to_ay} and copied_from_id = ${s.id}`;
        if (dup) continue;
        const [ns] = await tx`insert into fee_structure (enterprise_id, academic_year_id, fee_type_code, name, description, business_unit_id, branch_id, class_id, section_id, person_id, student_grade_id, copied_from_id, created_by)
          values (${u.enterpriseId}, ${o.to_ay}, ${s.fee_type_code}, ${s.name}, ${s.description}, ${s.business_unit_id}, ${s.branch_id}, ${s.class_id}, ${s.section_id}, ${s.person_id}, ${s.student_grade_id}, ${s.id}, ${u.username}) returning id`;
        for (const a of await tx`select * from fee_structure_amount where fee_structure_id = ${s.id}`) {
          const amt = Math.round((Number(a.amount) * (1 + pct / 100)) / round) * round;
          await tx`insert into fee_structure_amount values (${ns.id}, ${a.frequency_code}, ${amt})`;
        }
        n++;
      }
      // exam fees follow the same rule
      for (const e of await tx`select * from exam_fee where academic_year_id = ${o.from_ay}`) {
        const amt = Math.round((Number(e.amount) * (1 + pct / 100)) / round) * round;
        await tx`insert into exam_fee (academic_year_id, exam_type_code, student_grade_id, amount) values (${o.to_ay}, ${e.exam_type_code}, ${e.student_grade_id}, ${amt}) on conflict do nothing`;
      }
    });
    return { to: `/fees/structures?ay=${o.to_ay}`, msg: `${n} fee structure(s) have been copied${pct ? ` with a ${pct}% change` : ''}.` };
  });
}

// ------------------------------------------------------------- generate
/**
 * Scope for generating / rolling back fees: the narrowest of business unit,
 * branch, class, section or student. Levels above the chosen one are filled
 * in (and must match when also chosen). Returns a filter on the student's
 * assignment version (alias af) and a description for messages.
 */
async function feeScope(enterpriseId: string, o: Record<string, string | null>, on: string, studentNumbers?: string[]) {
  const up = async (table: string, col: string, id: string) => {
    const [r] = await sql`select ${sql(col)} v from ${sql(table + '_f')} where id = ${id} order by (${on}::date between effective_start_date and effective_end_date) desc, effective_start_date desc limit 1`;
    return r?.v ? String(r.v) : null;
  };
  const fill = (field: string, value: string | null, what: string) => {
    if (!value) return;
    if (o[field] && String(o[field]) !== value) throw new Error(`The chosen ${what} does not match – leave it empty or pick the matching one.`);
    o[field] = value;
  };
  // one or more students (by student number)
  const numbers = [...new Set([...(studentNumbers ?? []), ...(o.student_number ? [o.student_number] : [])].map((n) => n.trim()).filter(Boolean))];
  let personIds: string[] = [];
  if (numbers.length) {
    const rows = await sql`select person_id, upper(assignment_number) n from assignment where enterprise_id = ${enterpriseId} and assignment_type = 'STUDENT' and upper(assignment_number) in ${sql(numbers.map((n) => n.toUpperCase()))}`;
    const missing = numbers.filter((n) => !rows.some((r) => r.n === n.toUpperCase()));
    if (missing.length) throw new Error(`No student with number ${missing.join(', ')}`);
    personIds = rows.map((r) => String(r.person_id));
  }
  if (o.section_id) fill('class_id', await up('section', 'class_id', o.section_id), 'class (for the section)');
  if (o.class_id) fill('branch_id', await up('class', 'branch_id', o.class_id), 'branch (for the class)');
  if (o.branch_id) fill('business_unit_id', await up('branch', 'business_unit_id', o.branch_id), 'business unit (for the branch)');
  const name = async (table: string, id: string | null) => (id ? (await sql`select name from ${sql(table + '_f')} where id = ${id} order by effective_start_date desc limit 1`)[0]?.name : null);
  const what = numbers.length === 1 ? `student ${numbers[0]}` : numbers.length > 1 ? `${numbers.length} students (${numbers.slice(0, 5).join(', ')}${numbers.length > 5 ? ', …' : ''})`
    : o.section_id ? `section ${await name('class', o.class_id)} › ${await name('section', o.section_id)}`
    : o.class_id ? `class ${await name('class', o.class_id)}`
    : o.branch_id ? `branch ${await name('branch', o.branch_id)}`
    : o.business_unit_id ? `business unit ${await name('business_unit', o.business_unit_id)}` : 'all business units';
  const where = sql`
    ${personIds.length ? sql`and a.person_id in ${sql(personIds)}` : sql``}
    ${o.business_unit_id ? sql`and af.business_unit_id = ${o.business_unit_id}` : sql``}
    ${o.branch_id ? sql`and af.branch_id = ${o.branch_id}` : sql``}
    ${o.class_id ? sql`and af.class_id = ${o.class_id}` : sql``}
    ${o.section_id ? sql`and af.section_id = ${o.section_id}` : sql``}`;
  return { where, what };
}

export async function generateFees(fd: FormData) {
  const u = await requirePriv('CD_FEE_GENERATE_PRV', 'WRITE');
  await act(backOf(fd, '/fees/generate'), async () => {
    const o = formObj(fd);
    if (!o.academic_year_id) throw new Error('Academic year is required');
    const feeTypes = fd.getAll('fee_types').map(String).filter(Boolean);
    const [ay] = await sql`select * from academic_year where id = ${o.academic_year_id} and enterprise_id = ${u.enterpriseId}`;
    if (!ay) throw new Error('Academic year not found');
    const t = todayISO();
    const onDate = t < ay.start_date ? ay.start_date : t > ay.end_date ? ay.end_date : t;
    const scope = await feeScope(u.enterpriseId, o, onDate, fd.getAll('student_numbers').map(String));
    if (o._op === 'ROLLBACK') return rollbackFees(u, ay, scope, feeTypes, onDate);
    const students = await sql`
      select a.id assignment_id, a.person_id, a.original_start_date, af.* from assignment a
      join assignment_f af on af.id = a.id and ${onDate}::date between af.effective_start_date and af.effective_end_date
      join assignment_status_f st on st.id = af.assignment_status_id and ${onDate}::date between st.effective_start_date and st.effective_end_date
      where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STUDENT' and st.system_status_code = 'ACTIVE' ${scope.where}`;
    if (!students.length) throw new Error(`No active students found for ${scope.what} in ${ay.name}.`);
    let created = 0;
    const skipped = new Set<string>();
    await sql.begin(async (tx) => {
      for (const st of students) {
        const r = await generateStudentFees(tx, {
          enterpriseId: u.enterpriseId, personId: st.person_id, assignmentId: st.assignment_id, ay, asg: st,
          joinDate: st.original_start_date, by: u.username, feeTypes: feeTypes.length ? feeTypes : undefined,
        });
        created += r.created;
        r.skipped.forEach((x) => skipped.add(x));
      }
    });
    return { msg: `${created} fee installment(s) have been generated for ${students.length} active student(s) – ${scope.what}, ${ay.name}.${skipped.size ? ' Skipped: ' + [...skipped].join('; ') : ''}` };
  });
}

/**
 * Roll back chosen generated installments of one student. Lines with a receipt
 * or fee exception are refused (delete those first on the student's fee page).
 */
export async function rollbackInstallments(personId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_GENERATE_PRV', 'WRITE');
  await act(backOf(fd, '/fees/generate'), async () => {
    const ids = fd.getAll('demand_ids').map(String).filter(Boolean);
    if (!ids.length) throw new Error('Tick at least one installment to roll back.');
    const lines = await sql`select d.id, d.description, d.period_label, d.source_type, d.academic_year_id, d.fee_type_code,
        exists (select 1 from fee_allocation fa where fa.demand_id = d.id) paid, exists (select 1 from fee_exemption fe where fe.demand_id = d.id) excepted
      from fee_demand d where d.id in ${sql(ids)} and d.person_id = ${personId} and d.enterprise_id = ${u.enterpriseId}`;
    if (lines.length !== ids.length) throw new Error('Some installments were not found for this student. Refresh the page.');
    const bad = lines.filter((l) => l.source_type !== 'STRUCTURE' || l.paid || l.excepted);
    if (bad.length) throw new Error(`Cannot roll back ${bad.map((l) => `${l.description}${l.period_label ? ` ${l.period_label}` : ''}`).join(', ')}: only generated installments without receipts or fee exceptions can be rolled back.`);
    let cleared = 0;
    await sql.begin(async (tx) => {
      await tx`delete from fee_demand where id in ${tx(ids)}`;
      // the fee amount kept on the student for those years / fee types goes too
      for (const ayId of new Set(lines.map((l) => String(l.academic_year_id ?? '')).filter(Boolean))) {
        const [ay] = await tx`select * from academic_year where id = ${ayId}`;
        const types = [...new Set(lines.filter((l) => String(l.academic_year_id) === ayId).map((l) => String(l.fee_type_code)))];
        cleared += await clearStudentFeeAmounts(tx, [personId], ay, types, u.username);
      }
    });
    const [st] = await sql`select assignment_number from assignment where person_id = ${personId} and assignment_type = 'STUDENT'`;
    return { msg: `${ids.length} installment(s) of ${st?.assignment_number ?? 'the student'} have been rolled back: ${lines.map((l) => `${l.description}${l.period_label ? ` ${l.period_label}` : ''}`).join(', ')}.${cleared ? ' The fee amount kept on the student has been removed too – generating again uses the fee structures.' : ''}` };
  });
}

/**
 * Removes generated fee installments (from fee structures) for the scope, as
 * long as no payment has been recorded: a student whose generated lines in
 * scope have a receipt (active or cancelled) or a fee exception is skipped
 * entirely, so collected and audited fees are never touched.
 */
async function rollbackFees(u: SessionUser, ay: Record<string, any>, scope: { where: any; what: string }, feeTypes: string[], onDate: string) {
  // students in scope by their placement on the date (any status – withdrawn students included)
  const lines = await sql`
    select d.id, d.person_id, a.assignment_number,
      exists (select 1 from fee_allocation fa where fa.demand_id = d.id) paid,
      exists (select 1 from fee_exemption fe where fe.demand_id = d.id) excepted
    from fee_demand d
    join assignment a on a.person_id = d.person_id and a.assignment_type = 'STUDENT'
    join lateral (select * from assignment_f x where x.id = a.id order by (${onDate}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) af on true
    where d.enterprise_id = ${u.enterpriseId} and d.academic_year_id = ${ay.id} and d.source_type = 'STRUCTURE'
      ${feeTypes.length ? sql`and d.fee_type_code in ${sql(feeTypes)}` : sql``}
      ${scope.where}`;
  if (!lines.length) throw new Error(`There are no generated fees to roll back for ${scope.what} in ${ay.name}.`);
  const blocked = new Map<string, string>();
  const blockedIds = [...new Set(lines.filter((l) => l.paid || l.excepted).map((l) => String(l.person_id)))];
  if (blockedIds.length) {
    // name what blocks each student: their receipts and fee exceptions on these lines
    const inScope = lines.map((l) => l.id);
    const why = await sql`select a.person_id, a.assignment_number,
        (select string_agg(distinct fp.receipt_number || case when fp.status_code = 'CANCELLED' then ' (cancelled)' else '' end, ', ')
           from fee_allocation fa join fee_payment fp on fp.id = fa.payment_id where fa.demand_id in ${sql(inScope)} and fp.person_id = a.person_id) receipts,
        (select count(*) from fee_exemption fe join fee_demand d on d.id = fe.demand_id where fe.demand_id in ${sql(inScope)} and d.person_id = a.person_id)::int exceptions
      from assignment a where a.person_id in ${sql(blockedIds)} and a.assignment_type = 'STUDENT'`;
    for (const w of why) blocked.set(String(w.person_id), `${w.assignment_number} (${[w.receipts && `receipt ${w.receipts}`, w.exceptions && `${w.exceptions} fee exception(s)`].filter(Boolean).join('; ')})`);
  }
  const ids = lines.filter((l) => !blocked.has(String(l.person_id))).map((l) => l.id);
  const students = new Set(lines.filter((l) => !blocked.has(String(l.person_id))).map((l) => String(l.person_id)));
  let cleared = 0;
  if (ids.length) await sql.begin(async (tx) => {
    await tx`delete from fee_demand where id in ${tx(ids)}`;
    // the fee amount kept on the student (admission / Change Fee Frequency) goes too
    cleared = await clearStudentFeeAmounts(tx, [...students], ay, feeTypes, u.username);
  });
  const kept = [...blocked.values()];
  const keptMsg = kept.length ? ` ${kept.length} student(s) kept because payments or fee exceptions are recorded: ${kept.slice(0, 10).join(', ')}${kept.length > 10 ? ` and ${kept.length - 10} more` : ''}.` : '';
  const hint = ' To roll them back too, delete those receipts / fee exceptions on the student\'s fee page (Fees › Collect Fees › the student) and run Roll Back again.';
  if (!ids.length) throw new Error(`Nothing was rolled back for ${scope.what}: payments or fee exceptions are recorded for ${kept.slice(0, 10).join(', ')}${kept.length > 10 ? ` and ${kept.length - 10} more` : ''}.${hint}`);
  return { msg: `${ids.length} generated fee installment(s) have been rolled back for ${students.size} student(s) – ${scope.what}, ${ay.name}.${cleared ? ` The fee amount kept on ${cleared} student(s) has been removed too – generating again uses the fee structures.` : ''}${keptMsg}${kept.length ? hint : ''}` };
}

// ---------------------------------------------------- student fee page
async function demandPerson(demandId: string) {
  const [d] = await sql`select person_id, enterprise_id from fee_demand where id = ${demandId}`;
  if (!d) throw new Error('Fee line not found');
  return d.person_id as string;
}

/** Per-line status update: Paid / Partially paid / Exception full / Exception partial / Cancel. */
export async function demandAction(demandId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_COLLECT_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    const personId = await demandPerson(demandId);
    await assertStudentAccess(u, personId, await getAsOf());
    const [d] = await sql`select * from fee_demand_v where id = ${demandId}`;
    const [pend] = await sql`select coalesce(sum(amount), 0) p from fee_exemption where demand_id = ${demandId} and status_code = 'PENDING'`;
    const open = Number(d.balance_amount) - Number(pend.p);
    const amt = o.amount ? Number(o.amount) : NaN;
    switch (o.op) {
      case 'PAY_FULL':
      case 'PAY_PARTIAL': {
        const pay = o.op === 'PAY_FULL' ? Number(d.balance_amount) : amt;
        if (!(pay > 0)) throw new Error('Enter the amount received');
        await assertFinanceOpen(u, o.payment_date ?? todayISO());
        if (o.op === 'PAY_PARTIAL' && pay >= Number(d.balance_amount)) throw new Error('Partial amount must be less than the balance; use "Mark Paid" instead');
        let receipt = '';
        await sql.begin(async (tx) => {
          receipt = (await recordPayment(tx, { enterpriseId: u.enterpriseId, personId, amount: pay, date: o.payment_date ?? todayISO(), mode: o.payment_mode_code ?? 'CASH', reference: o.reference, demandIds: [demandId], by: u.username })).receipt;
        });
        return { msg: `Payment has been recorded. Receipt ${receipt}.` };
      }
      case 'EXEMPT_FULL':
      case 'EXEMPT_PARTIAL': {
        const ex = o.op === 'EXEMPT_FULL' ? open : amt;
        if (!(ex > 0)) throw new Error('Enter the exception amount');
        if (ex > open + 0.001) throw new Error(`Exception exceeds the open balance (${open})`);
        if (!o.reason_code) throw new Error('Exception reason is required');
        // own exceptions of approvers apply at once; others go through the Fee Exception approval rule
        const auto = can(u, 'CD_FEE_EXCEPTION_APPROVAL_PRV', 'WRITE');
        let submitted: { id: string; status: string } | null = null;
        await sql.begin(async (tx) => {
          const [e] = await tx`insert into fee_exemption (demand_id, amount, reason_code, remarks, status_code, requested_by, decided_by, decided_at)
            values (${demandId}, ${ex}, ${o.reason_code}, ${o.remarks}, ${auto ? 'APPROVED' : 'PENDING'}, ${u.username}, ${auto ? u.username : null}, ${auto ? new Date() : null}) returning id`;
          if (auto) return;
          const [st] = await tx`select a.assignment_number, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) n
            from assignment a where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`;
          submitted = await submitRequest(tx, u, {
            process: 'FEE_EXCEPTION', refTable: 'fee_exemption', refId: String(e.id), payload: { personId },
            facts: await feeExceptionFacts(d, ex, o.reason_code, personId, todayISO()),
            title: `Fee exception ${ex.toFixed(2)} – ${st?.n ?? ''} (${st?.assignment_number ?? ''})`,
            summary: `${d.description}${d.period_label ? ` ${d.period_label}` : ''} · reason ${o.reason_code}${o.remarks ? ` · ${o.remarks}` : ''}`,
          });
          // a "No approval required" rule matched: applied at once
          if (!submitted) await tx`update fee_exemption set status_code = 'APPROVED', decided_by = ${u.username + ' (no approval required)'}, decided_at = now() where id = ${e.id}`;
        });
        if (auto) return { msg: 'The fee exception has been applied.' };
        if (!submitted) return { msg: 'The fee exception has been applied – no approval is required for it.' };
        const done = (submitted as { status: string }).status === 'APPROVED';
        return { msg: done ? 'The fee exception has been applied (no approver was needed).' : 'The fee exception has been submitted for approval. Follow it under Approvals › My Requests.' };
      }
      case 'CANCEL': {
        if (!can(u, 'CD_FEE_CANCEL_PRV', 'WRITE')) throw new Error('You do not have permission to cancel fee lines');
        if (Number(d.paid_amount) > 0) throw new Error('This line has payments; cancel the payment receipts first');
        await sql`update fee_demand set cancelled_flag = 'Y', last_updated_by = ${u.username}, last_update_date = now() where id = ${demandId}`;
        return { msg: 'The fee line has been cancelled.' };
      }
    }
    throw new Error('Choose an action');
  });
}

/** One payment allocated across several selected lines (oldest first). */
export async function bulkPayment(personId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_COLLECT_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    await assertStudentAccess(u, personId, await getAsOf());
    const o = formObj(fd);
    const ids = fd.getAll('demand').map(String).filter(Boolean);
    const amount = Number(o.amount);
    if (!(amount > 0)) throw new Error('Enter the amount received');
    await assertFinanceOpen(u, o.payment_date ?? todayISO());
    let receipt = '';
    await sql.begin(async (tx) => {
      receipt = (await recordPayment(tx, { enterpriseId: u.enterpriseId, personId, amount, date: o.payment_date ?? todayISO(), mode: o.payment_mode_code ?? 'CASH', reference: o.reference, remarks: o.remarks, demandIds: ids.length ? ids : undefined, by: u.username })).receipt;
    });
    return { msg: `Payment of ${amount} has been recorded. Receipt ${receipt}.` };
  });
}

export async function addCharge(personId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_CHARGE_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    if (!o.fee_type_code || !o.description || !o.amount || !o.due_date) throw new Error('Fee type, description, amount and due date are required');
    const [a] = await sql`select a.id, af.business_unit_id, af.academic_year_id from assignment a left join assignment_f af on af.id = a.id and ${o.due_date}::date between af.effective_start_date and af.effective_end_date where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`;
    await addDemand(sql, { enterpriseId: u.enterpriseId, personId, feeType: o.fee_type_code, description: o.description, amount: Number(o.amount), dueDate: o.due_date, by: u.username, assignmentId: a?.id, buId: a?.business_unit_id, ayId: a?.academic_year_id });
    return { msg: 'The charge has been added.' };
  });
}

export async function cancelPayment(paymentId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_CANCEL_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const [pd] = await sql`select payment_date from fee_payment where id = ${paymentId} and enterprise_id = ${u.enterpriseId}`;
    if (!pd) throw new Error('Receipt not found');
    await assertFinanceOpen(u, pd.payment_date);
    await sql`update fee_payment set status_code = 'CANCELLED', remarks = coalesce(remarks || ' · ', '') || ${'Cancelled by ' + u.username} where id = ${paymentId}`;
    return { msg: 'The receipt has been cancelled; its amounts are outstanding again.' };
  });
}

/**
 * Delete a receipt completely (e.g. entered by mistake or for testing). Its
 * amounts become outstanding again; the fee lines themselves stay.
 */
export async function deletePayment(paymentId: string, fd: FormData) {
  // fee staff may delete the receipts they recorded; anyone else's needs the cancel privilege
  const u = await requireUser();
  if (!can(u, 'CD_FEE_CANCEL_PRV', 'WRITE') && !can(u, 'CD_FEE_COLLECT_PRV', 'WRITE')) redirect('/forbidden');
  await act(backOf(fd), async () => {
    const [p] = await sql`select fp.payment_date, fp.receipt_number, fp.amount, fp.person_id, fp.collected_by, fp.created_by, a.assignment_number from fee_payment fp
      left join assignment a on a.person_id = fp.person_id and a.assignment_type = 'STUDENT'
      where fp.id = ${paymentId} and fp.enterprise_id = ${u.enterpriseId}`;
    if (!p) throw new Error('Receipt not found');
    const mine = [p.collected_by, p.created_by].some((x) => x && String(x).toLowerCase() === u.username.toLowerCase());
    if (!can(u, 'CD_FEE_CANCEL_PRV', 'WRITE') && !mine) throw new Error(`Receipt ${p.receipt_number} was recorded by ${p.collected_by ?? p.created_by}. You can delete only the receipts you recorded – ask an administrator for this one.`);
    await assertStudentAccess(u, p.person_id, await getAsOf());
    await assertFinanceOpen(u, p.payment_date);
    await sql`delete from fee_payment where id = ${paymentId}`; // its allocations go with it
    return { msg: `Receipt ${p.receipt_number} (${Number(p.amount).toFixed(2)}) for ${p.assignment_number ?? 'the student'} has been deleted. The amounts are outstanding again.` };
  });
}

/** Delete a fee exception (requested, approved or rejected); the line's balance returns. */
export async function deleteExemption(exemptionId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_CANCEL_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const [e] = await sql`select e.amount, d.person_id, d.description, d.period_label from fee_exemption e join fee_demand d on d.id = e.demand_id
      where e.id = ${exemptionId} and d.enterprise_id = ${u.enterpriseId}`;
    if (!e) throw new Error('Fee exception not found');
    await assertStudentAccess(u, e.person_id, await getAsOf());
    await sql`delete from fee_exemption where id = ${exemptionId}`;
    return { msg: `The fee exception of ${Number(e.amount).toFixed(2)} on ${e.description}${e.period_label ? ` ${e.period_label}` : ''} has been deleted.` };
  });
}

export async function changeFrequency(personId: string, fd: FormData) {
  const u = await requirePriv('CD_FEE_COLLECT_PRV', 'WRITE');
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    const date = o.effective_date ?? todayISO();
    await assertStudentAccess(u, personId, date);
    if (!o.fee_frequency_code) throw new Error('Choose a frequency');
    // the assignment fee amount is per installment, so it is restated with the frequency (empty = Fee Structures)
    const amount = o.fee_amount ? Number(o.fee_amount) : null;
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Fee amount must be 0 or more');
    const [a] = await sql`select id from assignment where person_id = ${personId} and assignment_type = 'STUDENT'`;
    const { dtChange } = await import('@/lib/dt');
    const { actionByType } = await import('@/lib/people');
    const chg = await actionByType(u.enterpriseId, 'STUDENT', 'ASSIGNMENT_CHANGE', date);
    await sql.begin(async (tx) => {
      await dtChange(tx, 'assignment', a.id, date, 'UPDATE', { fee_frequency_code: o.fee_frequency_code, fee_type_code: amount === null ? null : 'TUITION', fee_amount: amount, action_id: chg?.id ?? null, action_reason_code: null, comments: 'Fee frequency changed' }, u.username);
      // cancel future unpaid tuition lines so they can be regenerated at the new frequency
      if (o.regenerate === 'Y') {
        const lines = await tx`select id from fee_demand_v where person_id = ${personId} and fee_type_code = 'TUITION' and period_start >= ${date} and paid_amount = 0 and exempted_amount = 0 and cancelled_flag = 'N'`;
        for (const l of lines) await tx`update fee_demand set cancelled_flag = 'Y' where id = ${l.id}`;
        const [cur] = await tx`select a.id assignment_id, a.original_start_date, af.* from assignment a join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date where a.id = ${a.id}`;
        const [ay] = await tx`select * from academic_year where id = ${cur.academic_year_id}`;
        if (ay) await generateStudentFees(tx, { enterpriseId: u.enterpriseId, personId, assignmentId: a.id, ay, asg: cur, joinDate: date > cur.original_start_date ? date : cur.original_start_date, by: u.username, feeTypes: ['TUITION'] });
      }
    });
    return { msg: `The fee frequency has been changed${amount !== null ? ` with a fee of ${amount.toFixed(2)} per installment` : ' (fee from Fee Structures)'}.` };
  });
}

// ----------------------------------------------------------- exemptions
// ------------------------------------------------------------ payment QR
export async function uploadPaymentQr(fd: FormData) {
  const u = await requirePriv('CD_PAYMENT_QR_PRV', 'WRITE');
  await act('/fees/payment-qr', async () => {
    const o = formObj(fd);
    const img = await imageToPng(fd.get('image'));
    if (!img) throw new Error('Choose the QR image');
    if (!o.label) throw new Error('Label is required (e.g. "GPay – Coach Ravi")');
    const branchLevel = can(u, 'CD_ALL_STUDENTS_DATA_PRV') && o.business_unit_id;
    if (!branchLevel && !u.personId) throw new Error('Your login is not linked to a staff record');
    await sql`insert into payment_qr (person_id, business_unit_id, label, upi_id, mime, data, created_by)
      values (${branchLevel ? null : u.personId}, ${branchLevel ? o.business_unit_id : null}, ${o.label}, ${o.upi_id}, ${img.mime}, ${img.data}, ${u.username})`;
    return { msg: 'The payment QR has been uploaded. It now appears on student fee pages.' };
  });
}

export async function togglePaymentQr(id: string, fd: FormData) {
  const u = await requirePriv('CD_PAYMENT_QR_PRV', 'WRITE');
  await act('/fees/payment-qr', async () => {
    const [q] = await sql`select * from payment_qr where id = ${id}`;
    if (!q) throw new Error('Not found');
    if (!can(u, 'CD_ALL_STUDENTS_DATA_PRV') && String(q.person_id) !== String(u.personId)) throw new Error('You can only manage your own QR codes');
    if (formObj(fd)._delete) await sql`delete from payment_qr where id = ${id}`;
    else await sql`update payment_qr set active_flag = case active_flag when 'Y' then 'N' else 'Y' end where id = ${id}`;
  });
}

// ------------------------------------------------------------ receipt signatures
export async function saveSignature(fd: FormData) {
  const u = await requirePriv('CD_RECEIPT_SIGNATURE_PRV', 'WRITE');
  await act('/fees/signatures', async () => {
    const o = formObj(fd);
    const cls = o.level === 'CLASS' ? o.class_id : null, br = o.level === 'CLASS' ? null : o.branch_id;
    if (!cls && !br) throw new Error(o.level === 'CLASS' ? 'Choose the class' : 'Choose the branch');
    if (!o.signer_name) throw new Error('Enter the name of the person signing');
    const img = await signatureToPng(fd.get('image'), o.drawn);
    if (!img) throw new Error('Draw the signature in the box or upload a picture of it');
    const [ok] = cls ? await sql`select 1 from class where id = ${cls} and enterprise_id = ${u.enterpriseId}` : await sql`select 1 from branch where id = ${br} and enterprise_id = ${u.enterpriseId}`;
    if (!ok) throw new Error('Not found');
    const [ex] = await sql`select id from receipt_signature where ${cls ? sql`class_id = ${cls}` : sql`branch_id = ${br}`}`;
    if (ex) await sql`update receipt_signature set signer_name = ${o.signer_name}, signer_title = ${o.signer_title}, mime = ${img.mime}, data = ${img.data}, last_updated_by = ${u.username}, last_update_date = now() where id = ${ex.id}`;
    else await sql`insert into receipt_signature (enterprise_id, branch_id, class_id, signer_name, signer_title, mime, data, created_by, last_updated_by)
      values (${u.enterpriseId}, ${br}, ${cls}, ${o.signer_name}, ${o.signer_title}, ${img.mime}, ${img.data}, ${u.username}, ${u.username})`;
    return { msg: `The signature of ${o.signer_name} has been ${ex ? 'replaced' : 'saved'}. It now prints on the fee receipts of that ${cls ? 'class' : 'branch'}.` };
  });
}

export async function deleteSignature(id: string) {
  const u = await requirePriv('CD_RECEIPT_SIGNATURE_PRV', 'WRITE');
  await act('/fees/signatures', async () => {
    const [r] = await sql`delete from receipt_signature where id = ${id} and enterprise_id = ${u.enterpriseId} returning signer_name`;
    if (!r) throw new Error('Not found');
    return { msg: `The signature of ${r.signer_name} has been deleted.` };
  });
}
