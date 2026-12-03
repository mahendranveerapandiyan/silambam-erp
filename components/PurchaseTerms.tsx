'use client';
import { useState } from 'react';

type Sup = { value: string; label: string; creditDays: number | null };
type Opt = { value: string; label: string };

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const show = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-');

/** Supplier, bill number / date and payment of a purchase; on credit the due date is the bill date + the supplier's credit days. */
export function PurchaseTerms({ suppliers, modes, today }: { suppliers: Sup[]; modes: Opt[]; today: string }) {
  const [sup, setSup] = useState('');
  const [pay, setPay] = useState('PAID');
  const [billDate, setBillDate] = useState(today);
  const s = suppliers.find((x) => x.value === sup);
  const days = s?.creditDays ?? 0;
  const due = billDate ? addDays(billDate, days) : '';
  return (
    <>
      <label className="block"><span className="label">Supplier{pay === 'CREDIT' && ' *'}</span>
        <select name="supplier_id" value={sup} onChange={(e) => setSup(e.target.value)} required={pay === 'CREDIT'} className="input">
          <option value="">— No supplier (e.g. a local shop) —</option>
          {suppliers.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <a className="link mt-0.5 block text-xs" href="/finance/customers#customer">+ Add a supplier (Customers &amp; Suppliers)</a></label>
      <label className="block"><span className="label">Bill / Invoice No.</span><input name="reference" className="input" /></label>
      <label className="block"><span className="label">Bill / Invoice Date *</span><input type="date" name="bill_date" value={billDate} max={today} required onChange={(e) => setBillDate(e.target.value)} className="input" /></label>
      <label className="block"><span className="label">Payment *</span>
        <select name="payment_status" value={pay} onChange={(e) => setPay(e.target.value)} className="input"><option value="PAID">Paid now</option><option value="CREDIT">On credit – pay the supplier later</option></select></label>
      {pay === 'PAID' ? (
        <label className="block"><span className="label">Paid by *</span>
          <select name="payment_mode_code" defaultValue="CASH" required className="input">{modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
      ) : (
        <div data-due-date>
          <span className="label">Due date</span>
          <div className="input flex items-center bg-slate-50 font-medium">{due ? show(due) : '—'}</div>
          <span className="mt-0.5 block text-xs text-slate-500">{!s ? 'Choose the supplier' : s.creditDays ? `Bill date + ${s.creditDays} credit day(s) of ${s.label.split(' – ')[0].replace(/ \(.*\)$/, '')}` : <>No credit days set for this supplier – due on the bill date. <a className="link" href={`/finance/customers?edit=${s.value}#customer`}>Set credit days</a></>}</span>
        </div>
      )}
    </>
  );
}
