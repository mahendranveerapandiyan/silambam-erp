import Link from 'next/link';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lk, lookupOptions } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { PageHeader, Flash, Field, Select, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit, ConfirmButton } from '@/components/client';
import { saveTxn, setFinanceLock } from './actions';
import { financeLockedUntil } from '@/lib/financeLock';
import { AdditionalFields, AdditionalValues } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';
import { resolveRange, rangeLabel } from '@/lib/period';
import { DateRangeFilter } from '@/components/DateRangeFilter';

export default async function Finance({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV');
  const sp = await searchParams;
  const asOf = await getAsOf();
  const r = resolveRange(sp, { from: `${todayISO().slice(0, 7)}-01`, to: todayISO() });
  const back = `/finance?from=${r.from}&to=${r.to}`;
  const bu = s(sp.bu);
  const L = await lk();
  const [bus, inc, exp, modes] = [await refOptions('business-units', u.enterpriseId, asOf), await lookupOptions('INCOME_CATEGORY', asOf), await lookupOptions('EXPENSE_CATEGORY', asOf), await lookupOptions('PAYMENT_MODE', asOf)];
  const lock = await financeLockedUntil(u.enterpriseId);
  const canLock = can(u, 'CD_FINANCE_LOCK_PRV', 'WRITE');
  const pendingExp = await sql`select r.id, r.title, r.summary, r.requested_by, r.created_at from approval_request r where r.enterprise_id = ${u.enterpriseId} and r.process_code = 'EXPENSE' and r.status_code = 'PENDING' order by r.created_at`;
  const rows = await sql`select t.*, (select id from finance_attachment a where a.finance_txn_id = t.id limit 1) att, (select name from business_unit_f b where b.id = t.business_unit_id order by effective_start_date desc limit 1) bu_name
    from finance_txn t where enterprise_id = ${u.enterpriseId} and txn_date between ${r.from} and ${r.to} ${bu ? sql`and business_unit_id = ${bu}` : sql``} order by txn_date desc, id desc`;
  const [fees] = await sql`select coalesce(sum(amount),0) a from fee_payment where enterprise_id = ${u.enterpriseId} and status_code = 'ACTIVE' and payment_date between ${r.from} and ${r.to} ${bu ? sql`and business_unit_id = ${bu}` : sql``}`;
  const income = rows.filter((r) => r.txn_kind === 'INCOME').reduce((a, r) => a + Number(r.amount), 0) + Number(fees.a);
  const expense = rows.filter((r) => r.txn_kind === 'EXPENSE').reduce((a, r) => a + Number(r.amount), 0);
  return (
    <div className="max-w-6xl">
      <PageHeader title="Income & Expenses" subtitle="Fee collections are included automatically. Record other income and all expenses here." actions={<Link href="/finance/purchase" className="btn btn-primary">Inventory Purchase</Link>} />
      <Flash sp={sp} />
      {lock && <div className="card mb-4 border-slate-300 bg-slate-50 text-sm">🔒 Finance is <b>locked up to {fmtDate(lock)}</b> – entries, receipts and payments on or before that day cannot be added, changed or deleted{u.roles.includes('ADMIN') ? ' (administrators still can)' : ''}.</div>}
      {canLock && (
        <form action={setFinanceLock} className="card mb-4 flex flex-wrap items-end gap-2">
          <Back to={back} />
          <Field label="Lock finance up to the end of"><input type="month" name="lock_month" defaultValue={lock ? lock.slice(0, 7) : ''} max={todayISO().slice(0, 7)} className="input w-44" /></Field>
          <button className="btn">Save lock</button>
          {lock && <button className="btn" name="unlock" value="1">Remove lock</button>}
          <span className="muted">Close a month once its accounts are checked.</span>
        </form>
      )}
      {pendingExp.length > 0 && (
        <div className="card mb-4 border-amber-300 bg-amber-50 text-sm">
          <h2 className="h2">Expenses waiting for approval</h2>
          <ul className="space-y-1">{pendingExp.map((r) => <li key={r.id}><Link className="link font-medium" href={`/approvals/requests/${r.id}`}>{r.title}</Link> · {r.summary} · by {r.requested_by}</li>)}</ul>
        </div>
      )}
      <form className="card mb-4 flex flex-wrap gap-2"><DateRangeFilter r={r} /><Select name="bu" options={bus} value={bu} empty="All business units" className="input max-w-xs" /><AutoSubmit /></form>
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Fee Collections</div><div className="text-[11px] text-slate-500">{rangeLabel(r)}</div><div className="text-xl font-bold">{money(fees.a)}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Total Income</div><div className="text-xl font-bold text-green-700">{money(income)}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Expenses</div><div className="text-xl font-bold text-red-700">{money(expense)}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Net</div><div className={`text-xl font-bold ${income - expense < 0 ? 'text-red-700' : ''}`}>{money(income - expense)}</div></div>
      </div>
      <form action={saveTxn} className="card mb-4 grid items-end gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Back to={back} />
        <Field label="Category *" className="sm:col-span-2">
          <select name="category" className="input" required defaultValue="">
            <option value="" disabled>Choose…</option>
            <optgroup label="Expense">{exp.filter((x) => x.value !== 'INVENTORY_PURCHASE').map((x) => <option key={x.value} value={`EXPENSE:${x.value}`} data-code={x.value}>{x.label}</option>)}</optgroup>
            <optgroup label="Income">{inc.map((x) => <option key={x.value} value={`INCOME:${x.value}`} data-code={x.value}>{x.label}</option>)}</optgroup>
          </select>
        </Field>
        <Field label="Date"><input type="date" name="txn_date" defaultValue={todayISO()} className="input" /></Field>
        <Field label="Amount *"><input name="amount" type="number" step="0.01" min="0.01" className="input" required /></Field>
        <Field label="Business Unit"><Select name="business_unit_id" options={bus} empty="Head office" /></Field>
        <Field label="Mode"><Select name="payment_mode_code" options={modes} value="CASH" empty={false} /></Field>
        <Field label="Description"><input name="description" className="input" /></Field>
        <Field label="Bill (photo / PDF)" className="sm:col-span-2"><input type="file" name="bill" accept="image/*,application/pdf" className="input" /></Field>
        <AdditionalFields enterpriseId={u.enterpriseId} context="FINANCE_ENTRY" dateField="txn_date" />
        <RequiredMarks enterpriseId={u.enterpriseId} page="FINANCE_ENTRY" />
        <button className="btn btn-primary">Add</button>
        <p className="muted sm:col-span-4 lg:col-span-8">Expenses that match an Approval Rule (Configuration › Approval Rules › Expense – by default ₹5,000 or more) wait for approval before they count.</p>
      </form>
      <div className="card overflow-x-auto">
        <table className="tbl"><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Business Unit</th><th>Description</th><th className="text-right">Amount</th><th>By</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td>{fmtDate(r.txn_date)}</td><td><Badge color={r.txn_kind === 'INCOME' ? 'green' : 'red'}>{r.txn_kind === 'INCOME' ? 'Income' : 'Expense'}</Badge></td>
              <td>{L(r.txn_kind === 'INCOME' ? 'INCOME_CATEGORY' : 'EXPENSE_CATEGORY', r.category_code)}</td><td>{r.bu_name ?? 'Head office'}</td><td>{r.description}{r.att && <> <a className="link text-xs" href={`/api/finance-attachment/${r.att}`} target="_blank">📎 bill</a></>}{r.payment_status === 'CREDIT' && <> <Badge color="amber">On credit · due {fmtDate(r.due_date)}</Badge></>}<AdditionalValues enterpriseId={u.enterpriseId} context={r.category_code === 'INVENTORY_PURCHASE' ? 'PURCHASE' : 'FINANCE_ENTRY'} attributes={r.attributes} />{r.supplier_name && <div className="text-xs text-slate-500">{r.supplier_name}{r.reference ? ` · ${r.reference}` : ''}</div>}</td>
              <td className="text-right">{money(r.amount)}</td><td className="text-xs">{r.created_by}</td>
              <td><form action={saveTxn}><Back to={back} /><input type="hidden" name="_delete" value={r.id} /><ConfirmButton className="btn btn-sm" message={r.category_code === 'INVENTORY_PURCHASE' ? 'Delete this purchase? Its items are taken back out of stock.' : 'Delete this entry?'}>✕</ConfirmButton></form></td></tr>))}</tbody></table>
        {!rows.length && <Empty />}
      </div>
    </div>
  );
}
