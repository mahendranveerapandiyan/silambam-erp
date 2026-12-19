import 'server-only';
import { sql } from './db';
import { can, type SessionUser } from './auth';
import { submitRequest } from './approvals';
import { feeExceptionFacts } from './approvalFacts';
import { todayISO } from './util';

/**
 * A fee exception on a fee line: applied at once for approvers (or when no approval rule needs one),
 * otherwise sent through the Fee Exception approval rule. Returns the message to show.
 */
export async function requestFeeException(u: SessionUser, demandId: string, amount: number, reasonCode: string, remarks: string | null) {
  const [d] = await sql`select * from fee_demand_v where id = ${demandId}`;
  if (!d) throw new Error('Fee line not found');
  const personId = String(d.person_id);
  const [pend] = await sql`select coalesce(sum(amount), 0) p from fee_exemption where demand_id = ${demandId} and status_code = 'PENDING'`;
  const open = Number(d.balance_amount) - Number(pend.p);
  if (!(amount > 0)) throw new Error('Enter the exception amount');
  if (amount > open + 0.001) throw new Error(`Exception exceeds the open balance (${open})`);
  if (!reasonCode) throw new Error('Exception reason is required');
  const auto = can(u, 'CD_FEE_EXCEPTION_APPROVAL_PRV', 'WRITE');
  let submitted: { id: string; status: string } | null = null;
  await sql.begin(async (tx) => {
    const [e] = await tx`insert into fee_exemption (demand_id, amount, reason_code, remarks, status_code, requested_by, decided_by, decided_at)
      values (${demandId}, ${amount}, ${reasonCode}, ${remarks}, ${auto ? 'APPROVED' : 'PENDING'}, ${u.username}, ${auto ? u.username : null}, ${auto ? new Date() : null}) returning id`;
    if (auto) return;
    const [st] = await tx`select a.assignment_number, (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) n
      from assignment a where a.person_id = ${personId} and a.assignment_type = 'STUDENT'`;
    submitted = await submitRequest(tx, u, {
      process: 'FEE_EXCEPTION', refTable: 'fee_exemption', refId: String(e.id), payload: { personId },
      facts: await feeExceptionFacts(d, amount, reasonCode, personId, todayISO()),
      title: `Fee exception ${amount.toFixed(2)} – ${st?.n ?? ''} (${st?.assignment_number ?? ''})`,
      summary: `${d.description}${d.period_label ? ` ${d.period_label}` : ''} · reason ${reasonCode}${remarks ? ` · ${remarks}` : ''}`,
    });
    // a "No approval required" rule matched: applied at once
    if (!submitted) await tx`update fee_exemption set status_code = 'APPROVED', decided_by = ${u.username + ' (no approval required)'}, decided_at = now() where id = ${e.id}`;
  });
  if (auto) return 'The fee exception has been applied.';
  if (!submitted) return 'The fee exception has been applied – no approval is required for it.';
  return (submitted as { status: string }).status === 'APPROVED' ? 'The fee exception has been applied (no approver was needed).' : 'The fee exception has been submitted for approval. Follow it under Approvals › My Requests.';
}
