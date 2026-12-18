import { sql, type Row } from '@/lib/db';
import { fmtDate, money, todayISO } from '@/lib/util';
import { Back, Empty } from '@/components/ui';
import { recordSchoolPayment } from '../actions';

/** Competition › Guest Fees: guest entry fees per school, and the payments each school made. */
export async function GuestFees({ c, back }: { c: Row; back: string }) {
  const rows = await sql`select s.id, s.name, s.contact_name, s.phone, count(e.id)::int entries, coalesce(sum(e.fee_amount), 0) due,
      (select coalesce(sum(p.amount), 0) from cmp_school_payment p where p.competition_id = ${c.id} and p.school_id = s.id) paid
    from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id join cmp_guest g on g.id = e.guest_id join cmp_school s on s.id = g.school_id
    where cc.competition_id = ${c.id} and e.status_code <> 'WITHDRAWN' group by s.id order by s.name`;
  const pays = await sql`select p.*, s.name school from cmp_school_payment p join cmp_school s on s.id = p.school_id where p.competition_id = ${c.id} order by p.payment_date desc, p.id desc`;
  return (
    <div className="space-y-4" data-guest-fees>
      <div className="card">
        <h2 className="h2 mb-2">Guest entry fees by school</h2>
        {rows.length ? <table className="tbl"><thead><tr><th>School</th><th>Contact</th><th className="text-right">Entries</th><th className="text-right">Due</th><th className="text-right">Paid</th><th className="text-right">Balance</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td className="font-medium">{r.name}</td><td className="text-sm">{[r.contact_name, r.phone].filter(Boolean).join(' · ')}</td><td className="text-right">{r.entries}</td>
            <td className="text-right">{money(r.due)}</td><td className="text-right">{money(r.paid)}</td><td className={`text-right font-semibold ${Number(r.due) - Number(r.paid) > 0 ? 'text-red-700' : 'text-green-700'}`}>{money(Number(r.due) - Number(r.paid))}</td></tr>)}</tbody></table>
          : <Empty>No guest participants registered.</Empty>}
      </div>
      {rows.length > 0 && (
        <form action={recordSchoolPayment.bind(null, String(c.id))} className="card grid gap-3 sm:grid-cols-5">
          <Back to={back} /><h2 className="h2 sm:col-span-5">Record a payment from a school</h2>
          <label className="text-sm">School<select name="school_id" className="input">{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="text-sm">Amount (₹)<input name="amount" type="number" min={1} step="0.01" required className="input" /></label>
          <label className="text-sm">Date<input name="payment_date" type="date" defaultValue={todayISO()} className="input" /></label>
          <label className="text-sm">Mode<select name="mode" className="input"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank transfer</option><option value="CHEQUE">Cheque</option></select></label>
          <label className="text-sm">Reference<input name="reference" className="input" /></label>
          <div><button className="btn btn-primary">Record payment</button></div>
        </form>
      )}
      {pays.length > 0 && <div className="card"><h2 className="h2 mb-2">Payments</h2><table className="tbl"><tbody>{pays.map((p) => <tr key={p.id}><td>{fmtDate(p.payment_date)}</td><td>{p.school}</td><td>{p.mode}{p.reference ? ` · ${p.reference}` : ''}</td><td className="text-right font-semibold">{money(p.amount)}</td><td className="text-xs text-slate-500">{p.created_by}</td></tr>)}</tbody></table></div>}
    </div>
  );
}
