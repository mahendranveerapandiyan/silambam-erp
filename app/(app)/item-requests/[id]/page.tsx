import { AdditionalValues } from '@/components/AdditionalFields';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, can, canAny } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, fmtDateTime, money, todayISO, addDays } from '@/lib/util';
import { TYPE_LABEL, STATUS_COLOR, stockAt, type ReqType } from '@/lib/itemRequests';
import { PageHeader, Flash, Field, Select, Back, Badge, type SP } from '@/components/ui';
import { ConfirmButton, ShowFor } from '@/components/client';
import { DueBadge, ITEM_STATUS_LABEL } from '@/components/ItemRequestTable';
import { cancelItemRequest, handOverItems, surrenderItems, extendItemPass } from '../actions';
import { lookupOptions, lk } from '@/lib/lookups';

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
  const held = (await sql`select count(*)::int n from stock_txn where item_request_id = ${id} and txn_type_code = 'REQUEST_HOLD'`)[0].n > 0;
  const exts = await sql`select * from item_request_extension where request_id = ${id} order by id`;
  const photos = await sql`select id, stage, created_by, creation_date from item_request_photo where request_id = ${id} order by id`;
  const [conds, modes, L] = [await lookupOptions('ITEM_CONDITION', todayISO()), await lookupOptions('PAYMENT_MODE', todayISO()), await lk()];
  const [ent] = await sql`select item_purchase_charge, item_max_pass_days from enterprise where id = ${u.enterpriseId}`;
  const total = lines.reduce((t, l) => t + Number(l.unit_price ?? 0) * Number(l.quantity), 0);
  const pendingExt = exts.find((x) => x.status_code === 'PENDING');
  const pass = r.request_type === 'PASS';
  const back = `/item-requests/${id}`;
  const open = (l: Record<string, any>) => Number(l.issued_qty) - Number(l.returned_qty) - Number(l.lost_qty);
  return (
    <div className="max-w-5xl">
      <PageHeader title={`${TYPE_LABEL[r.request_type as ReqType]} ${r.request_number}`}
        subtitle={<>{r.staff_name} · {r.bu_name} · <Badge color={STATUS_COLOR[r.status_code]}>{ITEM_STATUS_LABEL[r.status_code]}</Badge> <DueBadge r={r} />{held && <> <Badge color="blue">Stock held for this request</Badge></>}</>}
        actions={<><Link href={desk && !mine ? '/item-requests/desk' : '/item-requests'} className="btn">Back</Link>{r.approval_request_id && <Link href={`/approvals/requests/${r.approval_request_id}`} className="btn">Approval</Link>}</>} />
      <Flash sp={await searchParams} />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="label">Reason</div><div className="text-sm">{r.reason}</div><AdditionalValues enterpriseId={u.enterpriseId} context="ITEM_REQUEST" attributes={r.attributes} className="mt-1 text-sm" /></div>
        <div className="card"><div className="label">{pass ? 'From – To' : 'Type'}</div><div className="text-sm font-medium">{pass ? <>{fmtDate(r.from_date)} → {fmtDate(r.to_date)}</> : 'Internal Purchase (items for sale)'}</div></div>
        <div className="card"><div className="label">Decision</div><div className="text-sm">{r.decided_by ? <>{r.decided_by} · {fmtDateTime(r.decided_at)}</> : '—'}</div></div>
        <div className="card"><div className="label">Handed over</div><div className="text-sm">{r.issued_by ? <>{r.issued_by} · {fmtDateTime(r.issued_at)}</> : '—'}</div>
          {r.charge_mode && <div className="mt-1 text-xs">{r.charge_mode === 'PAID' ? <Badge color="green">Paid {money(r.charged_amount)} · {L('PAYMENT_MODE', r.payment_mode_code)}</Badge> : <Badge>Free – internal use</Badge>}</div>}</div>
      </div>

      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Item</th><th className="text-right">Requested</th><th className="text-right">Handed over</th>{pass && <><th className="text-right">Surrendered</th><th className="text-right">Lost / damaged</th><th className="text-right">Still out</th></>}<th className="text-right">Value</th><th>Condition</th>{r.status_code === 'APPROVED' && <th className="text-right">Stock</th>}</tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.id}><td>{l.name}{l.size_label ? ` – ${l.size_label}` : ''} <span className="font-mono text-xs text-slate-500">{l.code}</span></td>
              <td className="text-right">{Number(l.quantity)}</td><td className="text-right">{Number(l.issued_qty)}</td>
              {pass && <><td className="text-right">{Number(l.returned_qty)}</td><td className="text-right">{Number(l.lost_qty) || ''}</td><td className={`text-right font-semibold ${open(l) > 0 ? 'text-purple-700' : ''}`}>{open(l)}</td></>}
              <td className="text-right">{money(Number(l.unit_price ?? 0) * Number(l.quantity))}</td>
              <td className="text-xs">{l.issue_condition ? <>out: {L('ITEM_CONDITION', l.issue_condition)}</> : ''}{l.return_condition ? <><br />back: <span className={l.return_condition === 'DAMAGED' ? 'font-semibold text-red-700' : ''}>{L('ITEM_CONDITION', l.return_condition)}</span></> : ''}</td>
              {r.status_code === 'APPROVED' && (held ? <td className="text-right"><Badge color="green">Held</Badge></td> : <td className={`text-right ${(stock.get(String(l.item_id)) ?? 0) < Number(l.quantity) ? 'font-bold text-red-700' : ''}`}>{stock.get(String(l.item_id)) ?? 0}</td>)}
            </tr>))}</tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {desk && r.status_code === 'APPROVED' && (
          <form action={handOverItems.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Hand Over</h2>
            <p className="text-sm text-slate-600">Give the items to {r.staff_name}. Stock goes out of {r.bu_name}.{pass && <> They must be surrendered by <b>{fmtDate(r.to_date)}</b>.</>}</p>
            <table className="tbl"><thead><tr><th>Item</th><th>Condition going out</th></tr></thead>
              <tbody>{lines.map((l) => <tr key={l.id}><td>{l.name} × {Number(l.quantity)}</td><td><Select name={`cond_${l.id}`} options={conds} value="GOOD" empty="—" className="input" /></td></tr>)}</tbody></table>
            {!pass && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="Charge *" help={`Total ${money(total)}`}><select name="charge_mode" defaultValue={ent.item_purchase_charge} className="input"><option value="PAID">Paid now – income in Finance</option><option value="FREE">Free – internal use</option></select></Field>
                <div data-show-for-charge_mode="PAID"><Field label="Paid by *"><Select name="payment_mode_code" options={modes} value="CASH" required /></Field></div>
              </div>)}
            {!pass && <ShowFor select="charge_mode" />}
            <Field label="Photo (optional)" help="e.g. the items as handed over"><input type="file" name="photo" accept="image/*" capture="environment" className="input" /></Field>
            <Field label="Remarks"><input name="remarks" className="input" placeholder="e.g. serial numbers" /></Field>
            <ConfirmButton className="btn btn-primary" message={`Hand over the items of ${r.request_number} to ${r.staff_name}?`}>Hand Over</ConfirmButton>
          </form>
        )}
        {desk && pass && r.status_code === 'ISSUED' && (
          <form action={surrenderItems.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Surrender</h2>
            <p className="text-sm text-slate-600">Items given back go into stock again. Lost or damaged ones are written off.</p>
            <table className="tbl"><thead><tr><th>Item</th><th className="w-24">Back</th><th>Condition</th><th className="w-24">Lost / written off</th></tr></thead>
              <tbody>{lines.filter((l) => open(l) > 0).map((l) => (
                <tr key={l.id}><td>{l.name} <span className="text-xs text-slate-500">({open(l)} out)</span></td>
                  <td><input name={`back_${l.id}`} type="number" min={0} max={open(l)} defaultValue={open(l)} className="input" aria-label={`${l.name} back`} /></td>
                  <td><Select name={`cond_${l.id}`} options={conds} value="GOOD" empty="—" className="input" /></td>
                  <td><input name={`lost_${l.id}`} type="number" min={0} max={open(l)} defaultValue={0} className="input" aria-label={`${l.name} lost`} /></td></tr>))}</tbody></table>
            <Field label="Photo (optional)" help="e.g. damage on return"><input type="file" name="photo" accept="image/*" capture="environment" className="input" /></Field>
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
        {mine && pass && r.status_code === 'ISSUED' && (pendingExt
          ? <div className="card text-sm"><h2 className="h2">More Time</h2>Your request to keep the items until <b>{fmtDate(pendingExt.new_to_date)}</b> is waiting for approval.</div>
          : (
          <form action={extendItemPass.bind(null, id)} className="card space-y-2">
            <Back to={back} />
            <h2 className="h2">Ask for More Time</h2>
            <p className="text-sm text-slate-600">Due back on <b>{fmtDate(r.to_date)}</b>.{ent.item_max_pass_days ? ` A pass can run at most ${ent.item_max_pass_days} day(s) in all.` : ''} The extension goes for approval.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="New To date *"><input type="date" name="new_to_date" min={addDays(r.to_date, 1)} required className="input" /></Field>
              <Field label="Reason *"><input name="reason" required className="input" /></Field>
            </div>
            <button className="btn btn-primary">Ask for Extension</button>
          </form>))}
        {exts.length > 0 && (
          <div className="card text-sm"><h2 className="h2">Extensions</h2>
            <ul className="space-y-1">{exts.map((x) => <li key={x.id}>{fmtDate(x.old_to_date)} → <b>{fmtDate(x.new_to_date)}</b> <Badge color={x.status_code === 'APPROVED' ? 'green' : x.status_code === 'PENDING' ? 'amber' : x.status_code === 'REJECTED' ? 'red' : 'gray'}>{x.status_code.charAt(0) + x.status_code.slice(1).toLowerCase()}</Badge> <span className="text-slate-500">· {x.reason}</span></li>)}</ul></div>)}
        {photos.length > 0 && (
          <div className="card"><h2 className="h2">Photos</h2>
            <div className="flex flex-wrap gap-3">{photos.map((ph) => <a key={ph.id} href={`/api/item-photo/${ph.id}`} target="_blank" className="text-center text-xs"><img src={`/api/item-photo/${ph.id}`} alt={`${ph.stage} photo`} className="h-28 w-28 rounded object-cover" /><div>{ph.stage === 'HANDOVER' ? 'Hand-over' : 'Surrender'} · {fmtDate(String(ph.creation_date.toISOString?.() ?? ph.creation_date).slice(0, 10))}</div></a>)}</div></div>)}
        <div className="card">
          <h2 className="h2">History</h2>
          <ul className="space-y-1 text-sm">{hist.map((h) => <li key={h.id}><b>{h.action}</b> <span className="text-slate-500">· {h.by_user} · {fmtDateTime(h.at)}</span>{h.comments && <div className="text-slate-600">{h.comments}</div>}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
