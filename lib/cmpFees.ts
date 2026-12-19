import 'server-only';
import { sql } from './db';

/** The competition fee lines of a competition (students; guests pay through their school), with payments and exceptions. */
export async function competitionFees(compId: string, opts: { personIds?: string[]; description?: string } = {}) {
  if (opts.personIds && !opts.personIds.length) return [];
  return sql`select d.*, a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = d.person_id order by effective_start_date desc limit 1) student_name,
      (select c.name from assignment_f af join class_f c on c.id = af.class_id and current_date between c.effective_start_date and c.effective_end_date
        where af.id = a.id and current_date between af.effective_start_date and af.effective_end_date limit 1) class_name,
      (select string_agg(p.receipt_number, ', ') from fee_allocation fa join fee_payment p on p.id = fa.payment_id and p.status_code = 'ACTIVE' where fa.demand_id = d.id) receipts,
      (select max(p.payment_date) from fee_allocation fa join fee_payment p on p.id = fa.payment_id and p.status_code = 'ACTIVE' where fa.demand_id = d.id) paid_on,
      (select string_agg(distinct p.collected_by, ', ') from fee_allocation fa join fee_payment p on p.id = fa.payment_id and p.status_code = 'ACTIVE' where fa.demand_id = d.id) collected_by,
      (select coalesce(sum(e.amount), 0) from fee_exemption e where e.demand_id = d.id and e.status_code = 'PENDING') exception_pending,
      (select e.requested_by from fee_exemption e where e.demand_id = d.id order by e.id desc limit 1) exception_by
    from fee_demand_v d left join assignment a on a.person_id = d.person_id and a.assignment_type = 'STUDENT'
    where d.source_type = 'COMPETITION' and d.source_id = ${compId} and d.cancelled_flag = 'N'
      ${opts.personIds ? sql`and d.person_id in ${sql(opts.personIds)}` : sql``}
      ${opts.description ? sql`and d.description = ${opts.description}` : sql``}
    order by student_name`;
}

/** A fee line's state for the competition pages. */
export function feeState(d: Record<string, any>): { key: 'PAID' | 'EXEMPT' | 'REQUESTED' | 'PARTIAL' | 'PENDING'; label: string; color: string } {
  if (Number(d.balance_amount) <= 0) return Number(d.exempted_amount) > 0 && Number(d.paid_amount) <= 0 ? { key: 'EXEMPT', label: 'Exception', color: 'purple' } : { key: 'PAID', label: 'Paid', color: 'green' };
  if (Number(d.exception_pending) > 0) return { key: 'REQUESTED', label: 'Exception requested', color: 'blue' };
  if (Number(d.paid_amount) > 0) return { key: 'PARTIAL', label: 'Part paid', color: 'amber' };
  return { key: 'PENDING', label: 'Pending', color: 'red' };
}
