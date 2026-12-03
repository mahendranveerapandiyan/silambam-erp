import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lk, lookupOptions } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { allSupplierBalances, supplierLedger } from '@/lib/payables';
import { termsLabel } from '@/lib/paymentTerms';
import { PageHeader, Flash, Field, Select, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { paySupplier, deleteSupplierPayment } from '../actions';

/** What is owed to suppliers for purchases on credit; paying them. */
export default async function Payables({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV');
  const sp = await searchParams;
  const write = can(u, 'CD_FINANCE_TXN_PRV', 'WRITE');
  const today = todayISO();
  const all = (await allSupplierBalances(u.enterpriseId)).filter((r) => r.owed > 0 || r.paid > 0 || r.credit > 0);
  const sid = s(sp.supplier);
  const sup = sid ? (await sql`select * from customer where id = ${sid} and enterprise_id = ${u.enterpriseId}`)[0] : null;
  const led = sup ? await supplierLedger(sql, String(sup.id)) : null;
  const pays = sup ? await sql`select p.*, (select id from finance_attachment a where a.supplier_payment_id = p.id limit 1) att from supplier_payment p where p.supplier_id = ${sup.id} order by p.payment_date desc, p.id desc` : [];
  const [modes, bus, L] = [await lookupOptions('PAYMENT_MODE', today), await refOptions('business-units', u.enterpriseId, today), await lk()];
  const tot = all.reduce((a, r) => ({ out: a.out + r.outstanding, over: a.over + r.overdue }), { out: 0, over: 0 });
  return (
    <div className="max-w-6xl">
      <PageHeader title="Supplier Payables" subtitle="Purchases on credit, what has been paid and what is still owed. Payments and credit notes settle the oldest bills first."
        actions={<><Link href="/finance/purchase" className="btn">Inventory Purchase</Link><Link href="/finance/customers?f=SUPPLIER" className="btn">Suppliers</Link></>} />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Owed to suppliers</div><div className="text-xl font-bold">{money(tot.out)}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Overdue</div><div className={`text-xl font-bold ${tot.over > 0 ? 'text-red-700' : ''}`}>{money(tot.over)}</div></div>
        <div className="card"><div className="text-xs font-semibold uppercase text-gray-500">Suppliers with a balance</div><div className="text-xl font-bold">{all.filter((r) => r.outstanding > 0).length}</div></div>
      </div>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl"><thead><tr><th>Supplier</th><th className="text-right">Bought on credit</th><th className="text-right">Paid</th><th className="text-right">Credit notes</th><th className="text-right">Owed</th><th className="text-right">Overdue</th><th></th></tr></thead>
          <tbody>{all.map((r) => (
            <tr key={r.id} className={String(r.id) === sid ? 'bg-sky-50' : ''}>
              <td className="font-medium">{r.name} <span className="font-mono text-xs text-slate-500">{r.code}</span><div className="text-xs text-slate-500">{termsLabel(r.payment_terms_code, r.credit_days)}</div></td>
              <td className="text-right">{money(r.owed)}</td><td className="text-right">{money(r.paid)}</td><td className="text-right">{money(r.credit)}</td>
              <td className="text-right font-semibold">{r.outstanding > 0 ? money(r.outstanding) : r.creditAvailable > 0 ? <span className="text-purple-700">credit {money(r.creditAvailable)}</span> : '—'}</td>
              <td className={`text-right ${r.overdue > 0 ? 'font-semibold text-red-700' : ''}`}>{r.overdue > 0 ? money(r.overdue) : '—'}</td>
              <td><Link className="btn btn-sm" href={`/finance/payables?supplier=${r.id}#detail`}>Open</Link></td>
            </tr>))}</tbody></table>
        {!all.length && <Empty>No purchases on credit yet. Choose “On credit” on an Inventory Purchase to buy now and pay later.</Empty>}
      </div>

      {sup && led && (
        <div id="detail" className="grid gap-4 lg:grid-cols-3">
          <div className="card overflow-x-auto lg:col-span-2">
            <h2 className="h2">{sup.name} – bills on credit</h2>
            <table className="tbl"><thead><tr><th>Bought</th><th>Bill</th><th>Bill date</th><th>Due</th><th className="text-right">Amount</th><th className="text-right">Settled</th><th className="text-right">Open</th></tr></thead>
              <tbody>{led.bills.map((b) => (
                <tr key={b.id}><td>{fmtDate(b.txn_date)}</td><td>{b.reference}</td><td>{fmtDate(b.bill_date)}</td><td className={b.overdue ? 'font-semibold text-red-700' : ''}>{fmtDate(b.due_date)}{b.overdue && <> <Badge color="red">overdue</Badge></>}</td>
                  <td className="text-right">{money(b.amount)}</td><td className="text-right">{money(b.settled)}</td>
                  <td className="text-right">{b.open > 0 ? <b>{money(b.open)}</b> : <Badge color="green">Paid</Badge>}</td></tr>))}</tbody></table>
            {!led.bills.length && <Empty>No bills on credit.</Empty>}
            <h3 className="mb-1 mt-4 text-sm font-semibold">Payments</h3>
            <table className="tbl"><thead><tr><th>Date</th><th>Mode</th><th>Reference</th><th>Remarks</th><th className="text-right">Amount</th><th></th></tr></thead>
              <tbody>{pays.map((p) => (
                <tr key={p.id}><td>{fmtDate(p.payment_date)}</td><td>{L('PAYMENT_MODE', p.payment_mode_code)}</td><td>{p.reference}{p.att && <> · <a className="link" href={`/api/finance-attachment/${p.att}`} target="_blank">receipt</a></>}</td><td className="text-sm">{p.remarks}</td><td className="text-right">{money(p.amount)}</td>
                  <td>{write && <form action={deleteSupplierPayment.bind(null, String(p.id))}><Back to={`/finance/payables?supplier=${sup.id}`} /><ConfirmButton className="btn btn-sm" message="Delete this payment? The bills it paid become open again.">✕</ConfirmButton></form>}</td></tr>))}</tbody></table>
            {!pays.length && <Empty>No payments yet.</Empty>}
            {led.credit > 0 && <p className="mt-2 text-sm text-purple-800">Credit notes from purchase returns ({money(led.credit)}) are used against the oldest bills.</p>}
          </div>
          {write && (
            <form action={paySupplier} className="card space-y-2">
              <Back to={`/finance/payables?supplier=${sup.id}`} />
              <input type="hidden" name="supplier_id" value={String(sup.id)} />
              <h2 className="h2">Pay {sup.name}</h2>
              <p className="text-sm">Owed now: <b>{money(led.outstanding)}</b>{led.overdue > 0 && <> · <span className="text-red-700">{money(led.overdue)} overdue</span></>}</p>
              {sup.bank_details && <p className="rounded bg-slate-50 p-2 text-xs">Bank / UPI: {sup.bank_details}</p>}
              <Field label="Amount *"><input name="amount" type="number" min={0.01} step="0.01" max={led.outstanding || undefined} defaultValue={led.outstanding || ''} required className="input" disabled={!led.outstanding} /></Field>
              <Field label="Date *"><input name="payment_date" type="date" defaultValue={today} max={today} required className="input" /></Field>
              <Field label="Paid by *"><Select name="payment_mode_code" options={modes} value="UPI" required /></Field>
              <Field label="Paid from (business unit)"><Select name="business_unit_id" options={bus} empty="Head office" /></Field>
              <Field label="Reference / UTR"><input name="reference" className="input" /></Field>
              <Field label="Remarks"><input name="remarks" className="input" /></Field>
              <Field label="Payment receipt (photo or PDF)"><input type="file" name="bill" accept="image/*,application/pdf" className="input" /></Field>
              <button className="btn btn-primary" disabled={!led.outstanding}>Record Payment</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
