import Link from 'next/link';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { lk, lookupOptions } from '@/lib/lookups';
import { fmtDate, money, todayISO } from '@/lib/util';
import { returnableLines } from '@/lib/purchaseReturns';
import { PageHeader, Flash, Field, Select, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit, ConfirmButton, ShowFor } from '@/components/client';
import { savePurchaseReturn, removePurchaseReturn } from '../actions';

/** Items of an inventory purchase going back to the supplier. */
export default async function PurchaseReturns({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_TXN_PRV');
  const sp = await searchParams;
  const write = can(u, 'CD_FINANCE_TXN_PRV', 'WRITE');
  const E = u.enterpriseId, today = todayISO();
  const L = await lk();
  // purchases that still have something that can go back
  const purchases = await sql`select f.id, f.txn_date, f.amount, f.reference, f.supplier_name,
      (select name from business_unit_f b where b.id = f.business_unit_id order by effective_start_date desc limit 1) bu
    from finance_txn f where f.enterprise_id = ${E} and f.category_code = 'INVENTORY_PURCHASE'
      and exists (select 1 from stock_txn t where t.finance_txn_id = f.id and t.txn_type_code = 'RECEIPT')
    order by f.txn_date desc, f.id desc limit 200`;
  const pid = s(sp.purchase);
  const purchase = purchases.find((p) => String(p.id) === pid) ?? null;
  const lines: Record<string, any>[] = purchase ? (await returnableLines(sql, String(purchase.id))).map((l) => ({ ...(l as Record<string, any>), left: Math.min(Number(l.bought) - Number(l.returned), Number(l.in_stock)) })) : [];
  const [reasons, modes] = [await lookupOptions('PURCHASE_RETURN_REASON', today), await lookupOptions('PAYMENT_MODE', today)];
  const returns = await sql`select r.*, f.reference bill, f.txn_date bought_on,
      (select string_agg(i.name || coalesce(' ' || i.size_label, '') || ' × ' || trim(to_char(l.quantity, 'FM999990.##')), ', ' order by l.id) from purchase_return_line l join item i on i.id = l.item_id where l.return_id = r.id) items,
      (select name from customer x where x.id = r.supplier_id) supplier
    from purchase_return r join finance_txn f on f.id = r.purchase_txn_id where r.enterprise_id = ${E} order by r.return_date desc, r.id desc limit 100`;
  const label = (p: Record<string, any>) => `${fmtDate(p.txn_date)} · ${p.supplier_name ?? 'No supplier'}${p.reference ? ` · bill ${p.reference}` : ''} · ${money(p.amount)} · ${p.bu}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title="Purchase Returns" subtitle="Send items of a purchase back to the supplier: they leave stock, and the supplier refunds you or gives a credit note."
        actions={<><Link href="/finance/purchase" className="btn">Inventory Purchase</Link><Link href="/finance/customers?f=SUPPLIER" className="btn">Suppliers</Link></>} />
      <Flash sp={sp} />
      {write && (
        <div className="card mb-4">
          <h2 className="h2">New Return</h2>
          <form className="mb-3 flex flex-wrap items-end gap-2">
            <Field label="Purchase" className="min-w-[28rem]"><Select name="purchase" options={purchases.map((p) => ({ value: String(p.id), label: label(p) }))} value={pid} empty="Choose the purchase the items came from…" /></Field>
            <AutoSubmit />
          </form>
          {purchase && (lines.some((l) => l.left > 0) ? (
            <form action={savePurchaseReturn.bind(null, String(purchase.id))} className="space-y-3">
              <Back to={`/finance/purchase-returns?purchase=${purchase.id}`} />
              <table className="tbl">
                <thead><tr><th>Item</th><th className="text-right">Bought</th><th className="text-right">Returned</th><th className="text-right">In stock</th><th className="w-28">Return qty</th><th className="w-32">Value each</th></tr></thead>
                <tbody>{lines.map((l) => (
                  <tr key={l.item_id}>
                    <td>{l.name}{l.size_label ? ` – ${l.size_label}` : ''} <span className="font-mono text-xs text-slate-500">{l.code}</span><input type="hidden" name="r_item" value={l.item_id} /></td>
                    <td className="text-right">{Number(l.bought)}</td><td className="text-right">{Number(l.returned) || ''}</td>
                    <td className={`text-right ${Number(l.in_stock) < Number(l.bought) - Number(l.returned) ? 'text-amber-700' : ''}`}>{Number(l.in_stock)}</td>
                    <td><input name="r_qty" type="number" min={0} max={l.left} step={1} defaultValue={0} readOnly={l.left <= 0} className={`input ${l.left <= 0 ? "bg-slate-50" : ""}`} aria-label={`${l.name} return quantity`} /></td>
                    <td><input name="r_cost" type="number" min={0} step="0.01" defaultValue={Number(l.unit_cost ?? 0)} readOnly={l.left <= 0} className="input" aria-label={`${l.name} value`} /></td>
                  </tr>))}</tbody>
              </table>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Return date *"><input type="date" name="return_date" defaultValue={today} min={purchase.txn_date} max={today} required className="input" /></Field>
                <Field label="Reason *"><Select name="reason_code" options={reasons} required /></Field>
                <Field label="Settlement *"><select name="settlement_code" defaultValue="REFUND" className="input"><option value="REFUND">Refund received</option><option value="CREDIT">Credit note from supplier</option></select></Field>
                <div data-show-for-settlement_code="REFUND"><Field label="Refund by *"><Select name="payment_mode_code" options={modes} value="CASH" required /></Field></div>
                <Field label="Remarks" className="sm:col-span-4"><input name="remarks" className="input" placeholder="e.g. 2 sticks cracked on arrival" /></Field>
              </div>
              <ShowFor select="settlement_code" />
              <ConfirmButton className="btn btn-primary" message="Record this return? The items leave stock.">Record Return</ConfirmButton>
            </form>
          ) : <Empty>Nothing of this purchase can go back – it was returned already, or its stock has been sold or handed over.</Empty>)}
        </div>
      )}
      <div className="card overflow-x-auto">
        <h2 className="h2">Returns</h2>
        <table className="tbl">
          <thead><tr><th>Return</th><th>Date</th><th>Supplier</th><th>Purchase</th><th>Items</th><th>Reason</th><th>Settlement</th><th className="text-right">Value</th>{write && <th></th>}</tr></thead>
          <tbody>{returns.map((r) => (
            <tr key={r.id}>
              <td className="font-medium">{r.return_number}</td><td>{fmtDate(r.return_date)}</td><td>{r.supplier ?? '—'}</td>
              <td className="text-xs">{fmtDate(r.bought_on)}{r.bill ? ` · bill ${r.bill}` : ''}</td>
              <td className="text-sm">{r.items}</td>
              <td className="text-sm">{L('PURCHASE_RETURN_REASON', r.reason_code)}{r.remarks && <div className="text-xs text-slate-500">{r.remarks}</div>}</td>
              <td>{r.settlement_code === 'REFUND' ? <Badge color="green">Refund · {L('PAYMENT_MODE', r.payment_mode_code)}</Badge> : <Badge color="purple">Credit note</Badge>}</td>
              <td className="text-right">{money(r.amount)}</td>
              {write && <td><form action={removePurchaseReturn.bind(null, String(r.id))}><Back to="/finance/purchase-returns" /><ConfirmButton className="btn btn-sm" message={`Delete return ${r.return_number}? Its items come back into stock${r.settlement_code === 'REFUND' ? ' and the refund entry is removed' : ''}.`}>✕</ConfirmButton></form></td>}
            </tr>))}</tbody>
        </table>
        {!returns.length && <Empty>No purchase returns yet.</Empty>}
      </div>
    </div>
  );
}
