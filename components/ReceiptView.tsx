import { sql } from '@/lib/db';
import { lk } from '@/lib/lookups';
import { enterpriseInfo } from '@/lib/theme';
import { collectorName } from '@/lib/fees';
import { receiptSignature } from '@/lib/receipts';
import { fmtDate, money } from '@/lib/util';
import { PrintButton } from '@/components/client';

/** Loads a receipt (null when it does not exist in the enterprise). */
export async function loadReceipt(id: string, enterpriseId: string) {
  const [p] = await sql`select fp.*, ${collectorName} collector_name, a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = fp.person_id order by effective_start_date desc limit 1) full_name,
      (select name from business_unit_f b where b.id = fp.business_unit_id order by effective_start_date desc limit 1) bu_name
    from fee_payment fp join assignment a on a.person_id = fp.person_id and a.assignment_type = 'STUDENT' where fp.id = ${id} and fp.enterprise_id = ${enterpriseId}`;
  return p ?? null;
}

/** The printable fee receipt, signed with the class / branch signature (Fees › Receipt Signatures). */
export async function ReceiptView({ p, enterpriseId, back }: { p: Record<string, any>; enterpriseId: string; back?: React.ReactNode }) {
  const lines = await sql`select fa.amount, d.description, d.period_label, (select st.hsn_code from stock_txn st where st.fee_demand_id = d.id and st.hsn_code is not null limit 1) hsn
    from fee_allocation fa join fee_demand d on d.id = fa.demand_id where fa.payment_id = ${p.id} order by d.due_date`;
  const [ent, L, sig] = [await enterpriseInfo(enterpriseId), await lk(), await receiptSignature(String(p.person_id), String(p.payment_date))];
  return (
    <div className="mx-auto max-w-lg">
      <div className="mb-3 flex justify-end gap-2 no-print">{back}<PrintButton /></div>
      <div className="card">
        <div className="mb-3 border-b pb-3 text-center">
          {ent?.logo_url && <img src={ent.logo_url} alt="" className="mx-auto mb-1 h-12" />}
          <div className="text-lg font-bold">{ent?.name}</div><div className="text-sm">{p.bu_name}</div>
          <div className="mt-2 text-base font-semibold uppercase tracking-wider">Fee Receipt {p.status_code === 'CANCELLED' && <span className="text-red-600">(Cancelled)</span>}</div>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-1 text-sm">
          <div>Receipt No: <b>{p.receipt_number}</b></div><div className="text-right">Date: <b>{fmtDate(p.payment_date)}</b></div>
          <div>Student: <b>{p.full_name}</b></div><div className="text-right">{p.assignment_number}</div>
        </div>
        <table className="tbl"><thead><tr><th>Particulars</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i}><td>{l.description} {l.period_label}{l.hsn && <span className="ml-1 font-mono text-[11px] text-gray-500">HSN {l.hsn}</span>}</td><td className="text-right">{money(l.amount)}</td></tr>)}</tbody>
          <tfoot><tr className="font-bold"><td>Total</td><td className="text-right">{money(p.amount)}</td></tr></tfoot></table>
        <div className="mt-3 text-sm">Mode: {L('PAYMENT_MODE', p.payment_mode_code)}{p.reference && ` · Ref ${p.reference}`}</div>
        <div className="mt-6 flex items-end justify-between text-xs text-gray-500">
          <span>Collected by {p.collector_name}</span>
          <span className="text-center" data-receipt-signature>
            {sig && <img src={`/api/signature/${sig.id}`} alt={`Signature of ${sig.signer_name}`} className="mx-auto mb-1 h-14 max-w-[12rem] object-contain" />}
            {sig ? <span className="block font-medium text-gray-700">{sig.signer_name}</span> : null}
            <span className="block border-t border-gray-300 pt-0.5">{sig?.signer_title || 'Authorised signatory'}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
