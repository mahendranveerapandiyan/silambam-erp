import 'server-only';
import { sql } from './db';
import type { SessionUser } from './auth';
import { hireInTx, hashForRequest, type HireExtras } from './hire';
import { submitRequest } from './approvals';
import { hireFacts } from './approvalFacts';
import type { HirePayload } from './approvalHandlers';
import type { PersonKind } from './people';

const base = (k: PersonKind) => (k === 'STUDENT' ? '/students' : '/staff');

/**
 * Send a hire / admission for approval. The form is checked first by doing the
 * hire and rolling it back, so mistakes show now rather than at approval;
 * temporary passwords are stored hashed.
 */
export async function submitHire(u: SessionUser, kind: PersonKind, o: Record<string, string | null>, x: HireExtras, process: 'STUDENT_ADMISSION' | 'STAFF_HIRE') {
  class DryRunOk extends Error {}
  try {
    await sql.begin(async (tx) => { await hireInTx(tx, u, kind, o, x); throw new DryRunOk(); });
  } catch (e) {
    if (!(e instanceof DryRunOk)) throw e;
  }
  const form = { ...o };
  for (const k of ['parent_password', 'login_password']) form[k] = await hashForRequest(form[k]);
  const name = [o.first_name, o.last_name].filter(Boolean).join(' ') || o.existing_person_number || 'New person';
  const placement = kind === 'STUDENT' && o.class_id
    ? (await sql`select (select name from class_f where id = ${o.class_id} order by effective_start_date desc limit 1) c,
        (select name from section_f where id = ${o.section_id} order by effective_start_date desc limit 1) s`)[0]
    : null;
  const payload: HirePayload = { o: form, attributes: x.attributes, loginRoles: x.loginRoles, photo: x.photo ? { mime: x.photo.mime, b64: x.photo.data.toString('base64') } : null, background: x.background, siblings: x.siblings, assignmentAttributes: x.assignmentAttributes };
  const facts = await hireFacts(o);
  const r = await sql.begin((tx) => submitRequest(tx, u, {
    process, payload, facts,
    title: `${kind === 'STUDENT' ? 'Admission' : 'Hire'}: ${name}`,
    summary: [placement ? `${placement.c} › ${placement.s}` : null, `from ${o.hire_date}`, o.fee_amount ? `fee ${o.fee_amount} (${o.fee_frequency_code})` : null].filter(Boolean).join(' · '),
  }));
  if (!r) {
    // a "No approval required" rule matched: do it now
    let done = { personId: '', msg: '' };
    await sql.begin(async (tx) => { done = await hireInTx(tx, u, kind, o, x); });
    return { to: `${base(kind)}/${done.personId}`, msg: `${done.msg} No approval was required.` };
  }
  const [done] = r.status === 'APPROVED' ? await sql`select result_ref, result_message from approval_request where id = ${r.id}` : [];
  if (done?.result_ref) return { to: `${base(kind)}/${done.result_ref}`, msg: `${done.result_message} (no approver was needed)` };
  return { to: `/approvals/requests/${r.id}`, msg: `The ${kind === 'STUDENT' ? 'admission' : 'hire'} of ${name} has been submitted for approval.` };
}

