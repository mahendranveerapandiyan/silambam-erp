import { notFound } from 'next/navigation';
import { requireUser, can, canAny } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lk } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { movements, cashInHand, cashReceivers } from '@/lib/cash';
import { PageHeader, Flash, Field, Select, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit, ConfirmButton } from '@/components/client';
import { handOverCash, decideHandover } from './actions';

const KIND: Record<string, string> = { FEE: 'Fee', INCOME: 'Income', EXPENSE: 'Expense', SUPPLIER: 'Supplier', HANDOVER_OUT: 'Handed over', HANDOVER_IN: 'Received' };

/** My cash (collections, cash in hand, handover) and the office day book. */
export default async function CashBook({ searchParams }: { searchParams: SP }) {
  const u = await requireUser();
  const mine = can(u, 'CD_CASH_HANDOVER_PRV');
  const office = canAny(u, ['CD_FINANCE_TXN_PRV', 'CD_FINANCE_REPORT_PRV']);
  if (!mine && !office) notFound();
  const sp = await searchParams;
  const today = todayISO();
  const day = s(sp.date) && s(sp.date)! <= today ? s(sp.date)! : today;
  const L = await lk();
  const all = await cashInHand(u.enterpriseId);
  const me = all.find((x) => x.id === String(u.id));
  const toConfirm = await sql`select h.*, f.display_name from_name from cash_handover h join user_account f on f.id = h.from_user_id
    where h.enterprise_id = ${u.enterpriseId} and h.status_code = 'PENDING' and h.to_user_id = ${u.id} order by h.handover_date`;
  const myHand = await sql`select h.*, t.display_name to_name from cash_handover h join user_account t on t.id = h.to_user_id
    where h.from_user_id = ${u.id} order by h.handover_date desc, h.id desc limit 10`;
  const receivers = mine ? await cashReceivers(u.enterpriseId, u.id) : [];
  const dayMoves = await movements(u.enterpriseId, day, day, office ? null : u.username);
  const myDay = dayMoves.filter((m) => String(m.who).toLowerCase() === u.username.toLowerCase());
  // office: per collector on the day, by mode
  const people = new Map<string, { name: string; cash: number; upi: number; other: number; out: number; handed: number }>();
  for (const m of dayMoves) {
    const k = String(m.who).toLowerCase();
    const p = people.get(k) ?? { name: all.find((x) => x.username.toLowerCase() === k)?.name ?? m.who, cash: 0, upi: 0, other: 0, out: 0, handed: 0 };
    const a = Number(m.amt);
    if (m.kind === 'HANDOVER_OUT') p.handed += -a;
    else if (a < 0) { if (m.mode === 'CASH') p.out += -a; }
    else if (m.kind !== 'HANDOVER_IN') { if (m.mode === 'CASH') p.cash += a; else if (m.mode === 'UPI') p.upi += a; else p.other += a; }
    people.set(k, p);
  }
  const holders = all.filter((x) => Math.abs(x.cash) > 0.001 || x.pending > 0).sort((a, b) => b.cash - a.cash);
  return (
    <div className="max-w-7xl">
      <PageHeader title="Cash & Day Book" subtitle="Cash with each collector, handovers to the office and every day's collections." />
      <Flash sp={sp} />
      <form className="card mb-4 flex flex-wrap items-center gap-2"><span className="label mb-0">Day</span><input type="date" name="date" defaultValue={day} max={today} className="input w-44" /><AutoSubmit /></form>

      {toConfirm.length > 0 && (
        <div id="confirm" className="card mb-4 border-amber-300 bg-amber-50">
          <h2 className="h2">Cash handed to you – count and confirm</h2>
          <table className="tbl"><tbody>{toConfirm.map((h) => (
            <tr key={h.id}><td>{fmtDate(h.handover_date)}</td><td className="font-medium">{h.from_name}</td><td className="text-right font-semibold">{money(h.amount)}</td><td className="text-sm">{h.remarks}</td>
              <td className="whitespace-nowrap">
                <form action={decideHandover.bind(null, String(h.id))} className="flex gap-1"><Back to="/finance/cash" />
                  <input name="note" placeholder="Note (optional)" className="input w-40" />
                  <button className="btn btn-sm btn-primary" name="decision" value="CONFIRM">Confirm</button>
                  <ConfirmButton className="btn btn-sm" name="decision" value="REJECT" message={`Reject ₹${Number(h.amount)} from ${h.from_name}? The cash stays with them.`}>Reject</ConfirmButton></form></td></tr>))}</tbody></table>
        </div>
      )}

      {mine && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3">
          <div className="card">
            <div className="text-xs font-semibold uppercase text-gray-500">Cash with me</div>
            <div className="text-3xl font-bold" data-cash-in-hand>{money(Math.max(me?.cash ?? 0, 0))}</div>
            {(me?.cash ?? 0) < 0 && <div className="text-xs text-slate-500">You have paid out {money(-(me!.cash))} more cash than you collected (from office funds).</div>}
            {(me?.pending ?? 0) > 0 && <div className="text-sm text-amber-700">{money(me!.pending)} handed over, waiting for confirmation</div>}
            <div className="mt-3 text-sm">{fmtDate(day)}: received <b>{money(myDay.filter((m) => Number(m.amt) > 0 && m.kind !== 'HANDOVER_IN').reduce((t, m) => t + Number(m.amt), 0))}</b>
              {' '}(cash {money(myDay.filter((m) => Number(m.amt) > 0 && m.mode === 'CASH' && m.kind !== 'HANDOVER_IN').reduce((t, m) => t + Number(m.amt), 0))})</div>
          </div>
          <form action={handOverCash} className="card space-y-2">
            <Back to="/finance/cash" />
            <h2 className="h2">Hand Over Cash</h2>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Amount *"><input name="amount" type="number" min={1} step="0.01" defaultValue={Math.max(0, (me?.cash ?? 0) - (me?.pending ?? 0)) || ''} required className="input" /></Field>
              <Field label="Date *"><input name="handover_date" type="date" defaultValue={today} max={today} required className="input" /></Field>
            </div>
            <Field label="Given to *"><Select name="to_user_id" options={receivers.map((r) => ({ value: String(r.id), label: r.display_name }))} required /></Field>
            <Field label="Remarks"><input name="remarks" className="input" placeholder="e.g. week 48 fee cash" /></Field>
            <button className="btn btn-primary">Hand Over</button>
          </form>
          <div className="card overflow-x-auto">
            <h2 className="h2">My handovers</h2>
            <table className="tbl"><tbody>{myHand.map((h) => <tr key={h.id}><td>{fmtDate(h.handover_date)}</td><td>{h.to_name}</td><td className="text-right">{money(h.amount)}</td>
              <td><Badge color={h.status_code === 'CONFIRMED' ? 'green' : h.status_code === 'PENDING' ? 'amber' : 'red'}>{h.status_code === 'PENDING' ? 'Waiting' : h.status_code.charAt(0) + h.status_code.slice(1).toLowerCase()}</Badge></td></tr>)}</tbody></table>
            {!myHand.length && <Empty>None yet.</Empty>}
          </div>
        </div>
      )}

      {office && (
        <>
          <div className="card mb-4 overflow-x-auto" data-daybook>
            <h2 className="h2">Day book – {fmtDate(day)}</h2>
            <table className="tbl"><thead><tr><th>Collector</th><th className="text-right">Cash in</th><th className="text-right">UPI in</th><th className="text-right">Other in</th><th className="text-right">Cash paid out</th><th className="text-right">Handed over</th></tr></thead>
              <tbody>{[...people.values()].map((p) => <tr key={p.name}><td>{p.name}</td><td className="text-right">{money(p.cash)}</td><td className="text-right">{money(p.upi)}</td><td className="text-right">{money(p.other)}</td><td className="text-right">{money(p.out)}</td><td className="text-right">{money(p.handed)}</td></tr>)}</tbody>
              {people.size > 0 && <tfoot><tr className="font-semibold"><td>Total</td>{(['cash', 'upi', 'other', 'out', 'handed'] as const).map((k) => <td key={k} className="text-right">{money([...people.values()].reduce((t, p) => t + p[k], 0))}</td>)}</tr></tfoot>}</table>
            {!people.size && <Empty>No money moved on this day.</Empty>}
            <details className="mt-3 text-sm"><summary className="cursor-pointer text-slate-500">Every entry of the day</summary>
              <table className="tbl mt-2"><thead><tr><th>Type</th><th>By</th><th>Mode</th><th>Details</th><th className="text-right">Amount</th></tr></thead>
                <tbody>{dayMoves.map((m, i) => <tr key={i}><td>{KIND[m.kind]}</td><td>{m.who}</td><td>{L('PAYMENT_MODE', m.mode)}</td><td className="text-xs">{m.txt}</td><td className={`text-right ${Number(m.amt) < 0 ? 'text-red-700' : ''}`}>{money(m.amt)}</td></tr>)}</tbody></table></details>
          </div>
          <div className="card overflow-x-auto" data-holders>
            <h2 className="h2">Cash in hand now</h2>
            <table className="tbl"><thead><tr><th>Person</th><th className="text-right">Cash with them</th><th className="text-right">Waiting for confirmation</th></tr></thead>
              <tbody>{holders.filter((h) => h.cash > 0 || h.pending > 0).map((h) => <tr key={h.id}><td>{h.name} <span className="text-xs text-slate-500">{h.username}</span></td><td className="text-right font-semibold">{money(h.cash)}</td><td className="text-right">{h.pending ? money(h.pending) : '—'}</td></tr>)}</tbody>
              <tfoot><tr className="font-semibold"><td>Total with collectors</td><td className="text-right">{money(holders.filter((h) => h.cash > 0).reduce((t, h) => t + h.cash, 0))}</td><td /></tr></tfoot></table>
            {holders.some((h) => h.cash < 0) && <p className="muted mt-2">Paid out more cash than they collected (expenses or supplier payments from office funds): {holders.filter((h) => h.cash < 0).map((h) => `${h.name} ${money(-h.cash)}`).join(', ')}.</p>}
            {!holders.length && <Empty>Nobody holds cash.</Empty>}
          </div>
        </>
      )}
    </div>
  );
}
