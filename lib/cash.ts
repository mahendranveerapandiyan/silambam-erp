import 'server-only';
import { sql } from './db';

/*
 * Cash with each collector.
 *  In:  fee receipts in cash they recorded, other cash income they recorded (sales, refunds),
 *       cash handovers they received (confirmed).
 *  Out: cash expenses and supplier payments they recorded, cash they handed over (confirmed).
 *  Pending handovers stay with the collector until the receiver confirms them.
 */

/** Every money movement by person and mode in a date range (fees, other income, expenses, supplier payments, handovers). */
export async function movements(enterpriseId: string, from: string, to: string, username?: string | null) {
  const who = username ? sql`and lower(x.who) = lower(${username})` : sql``;
  return sql`select * from (
      select 'FEE' kind, p.payment_date d, p.collected_by who, p.payment_mode_code mode, p.amount amt, 'Fee receipt ' || p.receipt_number || ' – ' ||
        coalesce((select trim(concat_ws(' ', first_name, last_name)) from person_f f where f.id = p.person_id order by effective_start_date desc limit 1), '') txt, p.id ref
        from fee_payment p where p.enterprise_id = ${enterpriseId} and p.status_code = 'ACTIVE' and p.payment_date between ${from} and ${to}
      union all
      select 'INCOME', t.txn_date, t.created_by, t.payment_mode_code, t.amount, coalesce(t.description, t.category_code), t.id
        from finance_txn t where t.enterprise_id = ${enterpriseId} and t.txn_kind = 'INCOME' and t.txn_date between ${from} and ${to}
      union all
      select 'EXPENSE', t.txn_date, t.created_by, t.payment_mode_code, -t.amount, coalesce(t.description, t.category_code), t.id
        from finance_txn t where t.enterprise_id = ${enterpriseId} and t.txn_kind = 'EXPENSE' and t.payment_status = 'PAID' and t.txn_date between ${from} and ${to}
      union all
      select 'SUPPLIER', s.payment_date, s.created_by, s.payment_mode_code, -s.amount, 'Paid supplier ' || coalesce((select name from customer x where x.id = s.supplier_id), ''), s.id
        from supplier_payment s where s.enterprise_id = ${enterpriseId} and s.payment_date between ${from} and ${to}
      union all
      select 'HANDOVER_OUT', h.handover_date, f.username, 'CASH', -h.amount, 'Handed to ' || t.display_name, h.id
        from cash_handover h join user_account f on f.id = h.from_user_id join user_account t on t.id = h.to_user_id
        where h.enterprise_id = ${enterpriseId} and h.status_code = 'CONFIRMED' and h.handover_date between ${from} and ${to}
      union all
      select 'HANDOVER_IN', h.handover_date, t.username, 'CASH', h.amount, 'Received from ' || f.display_name, h.id
        from cash_handover h join user_account f on f.id = h.from_user_id join user_account t on t.id = h.to_user_id
        where h.enterprise_id = ${enterpriseId} and h.status_code = 'CONFIRMED' and h.handover_date between ${from} and ${to}
    ) x where x.who is not null ${who} order by x.d, x.kind, x.ref`;
}

/** Cash in hand of every login (all time), with handovers still waiting for confirmation. */
export async function cashInHand(enterpriseId: string) {
  const rows = await sql`select lower(x.who) who, sum(x.amt) cash from (
      select p.collected_by who, p.amount amt from fee_payment p where p.enterprise_id = ${enterpriseId} and p.status_code = 'ACTIVE' and p.payment_mode_code = 'CASH'
      union all select t.created_by, t.amount from finance_txn t where t.enterprise_id = ${enterpriseId} and t.txn_kind = 'INCOME' and t.payment_mode_code = 'CASH'
      union all select t.created_by, -t.amount from finance_txn t where t.enterprise_id = ${enterpriseId} and t.txn_kind = 'EXPENSE' and t.payment_status = 'PAID' and t.payment_mode_code = 'CASH'
      union all select s.created_by, -s.amount from supplier_payment s where s.enterprise_id = ${enterpriseId} and s.payment_mode_code = 'CASH'
      union all select f.username, -h.amount from cash_handover h join user_account f on f.id = h.from_user_id where h.enterprise_id = ${enterpriseId} and h.status_code = 'CONFIRMED'
      union all select t.username, h.amount from cash_handover h join user_account t on t.id = h.to_user_id where h.enterprise_id = ${enterpriseId} and h.status_code = 'CONFIRMED'
    ) x where x.who is not null group by 1`;
  const pend = await sql`select lower(f.username) who, sum(h.amount) a, count(*)::int n from cash_handover h join user_account f on f.id = h.from_user_id
    where h.enterprise_id = ${enterpriseId} and h.status_code = 'PENDING' group by 1`;
  const users = await sql`select id, lower(username) who, username, display_name, (select string_agg(role_code, ',') from user_role r where r.user_id = u.id) roles from user_account u where enterprise_id = ${enterpriseId}`;
  return users.map((u) => ({
    id: String(u.id), username: u.username as string, name: u.display_name as string, roles: String(u.roles ?? ''),
    cash: Number(rows.find((r) => r.who === u.who)?.cash ?? 0), pending: Number(pend.find((r) => r.who === u.who)?.a ?? 0),
  }));
}

/** Users who receive cash for the office: administrators and accountants. */
export async function cashReceivers(enterpriseId: string, exceptUserId: string) {
  return sql`select distinct u.id, u.display_name, u.username from user_account u join user_role r on r.user_id = u.id
    where u.enterprise_id = ${enterpriseId} and u.active_flag = 'Y' and r.role_code in ('ADMIN', 'ACCOUNTANT') and u.id <> ${exceptUserId} order by u.display_name`;
}
