import { money, fmtDate } from '@/lib/util';
import { lookupOptions } from '@/lib/lookups';
import { feeState } from '@/lib/cmpFees';
import { Back, Badge } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { competitionFeeAction } from '../feeActions';

/** Competition fee lines with Mark paid / Request exception (masters for their students, organisers for all). */
export async function CompFeeRows({ compId, rows, back, act, showClass = false }: { compId: string; rows: Record<string, any>[]; back: string; act: boolean; showClass?: boolean }) {
  const [modes, reasons] = [await lookupOptions('PAYMENT_MODE', new Date().toISOString().slice(0, 10)), await lookupOptions('EXEMPTION_REASON', new Date().toISOString().slice(0, 10))];
  return (
    <table className="tbl text-sm" data-comp-fees>
      <thead><tr><th>Student</th>{showClass && <th>Class</th>}<th>For</th><th className="text-right">Fee</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th>Status</th><th>Details</th>{act && <th>Action</th>}</tr></thead>
      <tbody>{rows.map((d) => {
        const st = feeState(d);
        const open = Number(d.balance_amount) > 0 && st.key !== 'REQUESTED';
        return (
          <tr key={d.id} data-fee-row={d.student_name}>
            <td className="font-medium">{d.student_name}<div className="text-xs text-slate-500">{d.assignment_number}</div></td>
            {showClass && <td className="text-xs">{d.class_name}</td>}
            <td className="text-xs">{String(d.description).split(' – ').slice(1).join(' – ') || d.description}</td>
            <td className="text-right">{money(d.amount)}</td><td className="text-right">{money(d.paid_amount)}</td><td className="text-right">{money(d.balance_amount)}</td>
            <td><Badge color={st.color}>{st.label}</Badge></td>
            <td className="text-xs text-slate-500">{d.receipts ? `Receipt ${d.receipts}${d.paid_on ? ` · ${fmtDate(d.paid_on)}` : ''}${d.collected_by ? ` · by ${d.collected_by}` : ''}` : ''}
              {Number(d.exempted_amount) > 0 ? ` Exception ${money(d.exempted_amount)}` : ''}{st.key === 'REQUESTED' ? `Exception of ${money(d.exception_pending)} asked by ${d.exception_by}` : ''}{!d.receipts && st.key === 'PENDING' ? `due ${fmtDate(d.due_date)}` : ''}</td>
            {act && <td>{open && <div className="flex flex-wrap gap-2">
              <form action={competitionFeeAction.bind(null, compId, String(d.id))} className="flex items-center gap-1" data-mark-paid>
                <Back to={back} /><input type="hidden" name="op" value="PAID" />
                <select name="payment_mode_code" className="input !w-28 !py-1 text-xs" defaultValue="CASH">{modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
                <ConfirmButton className="btn btn-sm btn-primary" message={`Mark ${money(d.balance_amount)} as paid by ${d.student_name}? A receipt is made.`}>Mark paid</ConfirmButton>
              </form>
              <form action={competitionFeeAction.bind(null, compId, String(d.id))} className="flex items-center gap-1" data-request-exception>
                <Back to={back} /><input type="hidden" name="op" value="EXCEPTION" />
                <select name="reason_code" required className="input !w-32 !py-1 text-xs" defaultValue=""><option value="" disabled>Reason…</option>{reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
                <input name="remarks" className="input !w-32 !py-1 text-xs" placeholder="Remarks" />
                <button className="btn btn-sm">Request exception</button>
              </form>
            </div>}</td>}
          </tr>);
      })}</tbody>
    </table>
  );
}
