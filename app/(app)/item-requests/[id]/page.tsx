import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, can, canAny } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, fmtDateTime, money } from '@/lib/util';
import { TYPE_LABEL, STATUS_COLOR, stockAt, type ReqType } from '@/lib/itemRequests';
import { PageHeader, Flash, Field, Back, Badge, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { DueBadge, ITEM_STATUS_LABEL } from '@/components/ItemRequestTable';
import { cancelItemRequest, handOverItems, surrenderItems } from '../actions';

export default async function ItemRequestDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requireUser();
  if (!canAny(u, ['CD_ITEM_REQUEST_PRV', 'CD_ITEM_ISSUE_PRV', 'CD_ITEM_REQUEST_SETUP_PRV'])) notFound();
  const { id } = await params;
  const [r] = await sql`select r.*, (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f x where x.id = r.person_id order by effective_start_date desc limit 1) staff_name,
      (select name from business_unit_f b where b.id = r.business_unit_id order by effective_start_date desc limit 1) bu_name
    from item_request r where r.id = ${id} and r.enterprise_id = ${u.enterpriseId}`;
  if (!r) notFound();
  const mine = String(r.requested_by_user_id) === String(u.id) || (!!u.personId && String(r.person_id) === String(u.personId));
  const desk = can(u, 'CD_ITEM_ISSUE_PRV', 'WRITE');
  if (!mine && !canAny(u, ['CD_ITEM_ISSUE_PRV', 'CD_ITEM_REQUEST_SETUP_PRV'])) {
    // approvers of the request may look too
    const [t] = r.approval_request_id ? await sql`select 1 from approval_task where request_id = ${r.approval_request_id} and approver_user_id = ${u.id}` : [];
    if (!t) notFound();
  }
  const lines = await sql`select l.*, i.code, i.name, i.size_label from item_request_line l join item i on i.id = l.item_id where l.request_id = ${id} order by l.id`;
  const stock = await stockAt(sql, String(r.business_unit_id), lines.map((l) => String(l.item_id)));
  const hist = await sql`select * from item_request_history where request_id = ${id} order by at, id`;
  const pass = r.request_type === 'PASS';
  const back = `/item-requests/${id}`;
  const open = (l: Record<string, any>) => Number(l.issued_qty) - Number(l.returned_qty) - Number(l.lost_qty);
  return (
    <div className="max-w-5xl">
      <PageHeader title={`${TYPE_LABEL[r.request_type as ReqType]} ${r.request_number}`}
        subtitle={<>{r.staff_name} · {r.bu_name} · <Badge color={STATUS_COLOR[r.status_code]}>{ITEM_STATUS_LABEL[r.status_code]}</Badge> <DueBadge r={r} /></>}
        actions={<><Link href={desk && !mine ? '/item-requests/desk' : '/item-requests'} className="btn">Back</Link>{r.approval_request_id && <Link href={`/approvals/requests/${r.approval_request_id}`} className="btn">Approval</Link>}</>} />
      <Flash sp={await searchParams} />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="label">Reason</div><div className="text-sm">{r.reason}</div></div>
        <div className="card"><div className="label">{pass ? 'From – To' : 'Type'}</div><div className="text-sm font-medium">{pass ? <>{fmtDate(r.from_date)} → {fmtDate(r.to_date)}</> : 'Internal Purchase (items for sale)'}</div></div>
        <div className="card"><div className="label">Decision</div><div className="text-sm">{r.decided_by ? <>{r.decided_by} · {fmtDateTime(r.decided_at)}</> : '—'}</div></div>
        <div className="card"><div className="label">Handed over</div><div className="text-sm">{r.issued_by ? <>{r.issued_by} · {fmtDateTime(r.issued_at)}</> : '—'}</div></div>
      </div>

      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Item</th><th className="text-right">Requested</th><th className="text-right">Handed over</th>{pass && <><th className="text-right">Surrendered</th><th className="text-right">Lost / damaged</th><th className="text-right">Still out</th></>}<th className="text-right">Value</th>{r.status_code === 'APPROVED' && <th className="text-right">In stock</th>}</tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.id}><td>{l.name}{l.size_label ? ` – ${l.size_label}` : ''} <span className="font-mono text-xs text-slate-500">{l.code}</span></td>
              <td className="text-right">{Number(l.quantity)}</td><td className="text-right">{Number(l.issued_qty)}</td>
              {pass && <><td className="text-right">{Number(l.returned_qty)}</td><td className="text-right">{Number(l.lost_qty) || ''}</td><td className={`text-right font-semibold ${open(l) > 0 ? 'text-purple-700' : ''}`}>{open(l)}</td></>}
              <td className="text-right">{money(Number(l.unit_price ?? 0) * Number(l.quantity))}</td>
              {r.status_code === 'APPROVED' && <td className={`text-right ${(stock.get(String(l.item_id)) ?? 0) < Number(l.quantity) ? 'font-bold text-red-700' : ''}`}>{stock.get(String(l.item_id)) ?? 0}</td>}
            </tr>))}</tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {desk && r.status_code === 'APPROVED' && (
          <form action={handOverItems.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Hand Over</h2>
            <p className="text-sm text-slate-600">Give the items to {r.staff_name}. Stock goes out of {r.bu_name}.{pass && <> They must be surrendered by <b>{fmtDate(r.to_date)}</b>.</>}</p>
            <Field label="Remarks"><input name="remarks" className="input" placeholder="e.g. condition, serial numbers" /></Field>
            <ConfirmButton className="btn btn-primary" message={`Hand over the items of ${r.request_number} to ${r.staff_name}?`}>Hand Over</ConfirmButton>
          </form>
        )}
        {desk && pass && r.status_code === 'ISSUED' && (
          <form action={surrenderItems.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Surrender</h2>
            <p className="text-sm text-slate-600">Items given back go into stock again. Lost or damaged ones are written off.</p>
            <table className="tbl"><thead><tr><th>Item</th><th className="w-24">Back</th><th className="w-24">Lost / damaged</th></tr></thead>
              <tbody>{lines.filter((l) => open(l) > 0).map((l) => (
                <tr key={l.id}><td>{l.name} <span className="text-xs text-slate-500">({open(l)} out)</span></td>
                  <td><input name={`back_${l.id}`} type="number" min={0} max={open(l)} defaultValue={open(l)} className="input" aria-label={`${l.name} back`} /></td>
                  <td><input name={`lost_${l.id}`} type="number" min={0} max={open(l)} defaultValue={0} className="input" aria-label={`${l.name} lost`} /></td></tr>))}</tbody></table>
            <Field label="Remarks"><input name="remarks" className="input" /></Field>
            <ConfirmButton className="btn btn-primary" message={`Record the surrender for ${r.request_number}?`}>Record Surrender</ConfirmButton>
          </form>
        )}
        {(mine || desk) && ['PENDING', 'APPROVED'].includes(r.status_code) && (
          <form action={cancelItemRequest.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Cancel Request</h2>
            <Field label="Why"><input name="comments" className="input" /></Field>
            <ConfirmButton className="btn btn-danger" message={`Cancel ${r.request_number}?`}>Cancel Request</ConfirmButton>
          </form>
        )}
        <div className="card">
          <h2 className="h2">History</h2>
          <ul className="space-y-1 text-sm">{hist.map((h) => <li key={h.id}><b>{h.action}</b> <span className="text-slate-500">· {h.by_user} · {fmtDateTime(h.at)}</span>{h.comments && <div className="text-slate-600">{h.comments}</div>}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
