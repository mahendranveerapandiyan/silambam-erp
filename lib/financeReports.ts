import 'server-only';
import { sql } from './db';
import { monthsBetween, monthLabel } from './period';
import { supplierLedger } from './payables';

export type Table = { title: string; head: string[]; rows: (string | number)[][]; foot?: (string | number)[]; money?: number[] };

const r2 = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const buName = (col: ReturnType<typeof sql>) => sql`(select name from business_unit_f b where b.id = ${col} order by effective_start_date desc limit 1)`;

/** Profit & Loss by month (fees, other income by category, expenses by category) and by business unit. */
export async function profitAndLoss(enterpriseId: string, from: string, to: string, bu: string | null): Promise<Table[]> {
  const months = monthsBetween(from, to);
  const buF = (c: string) => (bu ? sql`and ${sql(c)} = ${bu}` : sql``);
  const fees = await sql`select to_char(payment_date, 'YYYY-MM') m, sum(amount) a from fee_payment
    where enterprise_id = ${enterpriseId} and status_code = 'ACTIVE' and payment_date between ${from} and ${to} ${buF('business_unit_id')} group by 1`;
  const txns = await sql`select t.txn_kind, t.category_code, lv.meaning, to_char(t.txn_date, 'YYYY-MM') m, sum(t.amount) a from finance_txn t
    left join lookup_value lv on lv.lookup_type = case t.txn_kind when 'INCOME' then 'INCOME_CATEGORY' else 'EXPENSE_CATEGORY' end and lv.lookup_code = t.category_code
    where t.enterprise_id = ${enterpriseId} and t.txn_date between ${from} and ${to} ${buF('t.business_unit_id')} group by 1, 2, 3, 4`;
  const line = (label: string, get: (m: string) => number) => { const v = months.map(get); return [label, ...v.map(r2), r2(v.reduce((a, b) => a + b, 0))]; };
  const cats = (kind: string) => [...new Map(txns.filter((t) => t.txn_kind === kind).map((t) => [t.category_code, t.meaning ?? t.category_code])).entries()];
  const sum = (kind: string, cat: string | null) => (m: string) => txns.filter((t) => t.txn_kind === kind && (cat === null || t.category_code === cat) && t.m === m).reduce((a, t) => a + Number(t.a), 0);
  const feeM = (m: string) => Number(fees.find((f) => f.m === m)?.a ?? 0);
  const incomeRows = [line('Fee collections', feeM), ...cats('INCOME').map(([c, l]) => line(String(l), sum('INCOME', c)))];
  const expenseRows = cats('EXPENSE').map(([c, l]) => line(String(l), sum('EXPENSE', c)));
  const totInc = line('Total income', (m) => feeM(m) + sum('INCOME', null)(m));
  const totExp = line('Total expenses', sum('EXPENSE', null));
  const net = line('Net (income − expenses)', (m) => feeM(m) + sum('INCOME', null)(m) - sum('EXPENSE', null)(m));
  const head = ['', ...months.map(monthLabel), 'Total'];
  const moneyCols = head.map((_, i) => i).slice(1);
  const pl: Table = { title: 'Profit & Loss by month', head, rows: [['INCOME', ...months.map(() => ''), ''], ...incomeRows, totInc, ['EXPENSES', ...months.map(() => ''), ''], ...expenseRows, totExp], foot: net, money: moneyCols };

  const byBu = await sql`select ${buName(sql`x.bu`)} name, sum(x.inc) inc, sum(x.exp) exp from (
      select business_unit_id bu, amount inc, 0 exp from fee_payment where enterprise_id = ${enterpriseId} and status_code = 'ACTIVE' and payment_date between ${from} and ${to}
      union all select business_unit_id, case when txn_kind = 'INCOME' then amount else 0 end, case when txn_kind = 'EXPENSE' then amount else 0 end
        from finance_txn where enterprise_id = ${enterpriseId} and txn_date between ${from} and ${to}) x
    ${bu ? sql`where x.bu = ${bu}` : sql``} group by x.bu order by 1 nulls first`;
  const buRows = byBu.map((b) => [String(b.name ?? 'Head office'), r2(b.inc), r2(b.exp), r2(Number(b.inc) - Number(b.exp))]);
  const branch: Table = { title: 'By business unit', head: ['Business unit', 'Income', 'Expenses', 'Net'], rows: buRows, money: [1, 2, 3],
    foot: ['Total', ...[1, 2, 3].map((i) => r2(buRows.reduce((t, r) => t + Number(r[i]), 0)))] };
  return [pl, branch];
}

/** Stock on hand at cost (latest purchase cost, else the item price) per business unit. */
export async function stockValuation(enterpriseId: string, bu: string | null): Promise<Table[]> {
  const rows = await sql`select ${buName(sql`s.business_unit_id`)} bu, i.code, i.name, i.size_label, s.q,
      coalesce((select t.unit_price from stock_txn t where t.item_id = i.id and t.txn_type_code in ('RECEIPT', 'OPENING') and t.unit_price is not null order by t.txn_date desc, t.id desc limit 1), i.unit_price) cost
    from (select item_id, business_unit_id, sum(quantity) q from stock_txn group by 1, 2) s join item i on i.id = s.item_id
    where i.enterprise_id = ${enterpriseId} and s.q <> 0 ${bu ? sql`and s.business_unit_id = ${bu}` : sql``} order by 1, i.name`;
  const body = rows.map((r) => [String(r.bu), r.code, `${r.name}${r.size_label ? ` ${r.size_label}` : ''}`, r2(r.q), r2(r.cost), r2(Number(r.q) * Number(r.cost))]);
  return [{ title: 'Stock valuation at cost', head: ['Business unit', 'Code', 'Item', 'Quantity', 'Unit cost', 'Value'], rows: body, money: [4, 5],
    foot: ['Total', '', '', r2(body.reduce((t, r) => t + Number(r[3]), 0)), '', r2(body.reduce((t, r) => t + Number(r[5]), 0))] }];
}

/** Per supplier: purchases (paid / on credit), returns and payments in the period; owed and overdue now. */
export async function supplierSummary(enterpriseId: string, from: string, to: string, bu: string | null): Promise<Table[]> {
  const sups = await sql`select s.id, s.code, s.name,
      coalesce((select sum(amount) from finance_txn f where f.supplier_id = s.id and f.category_code = 'INVENTORY_PURCHASE' and f.payment_status = 'PAID' and f.txn_date between ${from} and ${to} ${bu ? sql`and f.business_unit_id = ${bu}` : sql``}), 0) cash,
      coalesce((select sum(amount) from finance_txn f where f.supplier_id = s.id and f.category_code = 'INVENTORY_PURCHASE' and f.payment_status = 'CREDIT' and f.txn_date between ${from} and ${to} ${bu ? sql`and f.business_unit_id = ${bu}` : sql``}), 0) credit,
      coalesce((select sum(amount) from purchase_return r where r.supplier_id = s.id and r.return_date between ${from} and ${to} ${bu ? sql`and r.business_unit_id = ${bu}` : sql``}), 0) returned,
      coalesce((select sum(amount) from supplier_payment p where p.supplier_id = s.id and p.payment_date between ${from} and ${to}), 0) paid
    from customer s where s.enterprise_id = ${enterpriseId} and (s.is_supplier = 'Y' or exists (select 1 from finance_txn f where f.supplier_id = s.id)) order by s.name`;
  const body: (string | number)[][] = [];
  for (const s of sups) {
    const led = await supplierLedger(sql, String(s.id));
    if (!Number(s.cash) && !Number(s.credit) && !Number(s.returned) && !Number(s.paid) && !led.outstanding) continue;
    body.push([`${s.name} (${s.code})`, r2(s.cash), r2(s.credit), r2(s.returned), r2(s.paid), r2(led.outstanding), r2(led.overdue)]);
  }
  return [{ title: 'Supplier summary', head: ['Supplier', 'Bought – paid', 'Bought – on credit', 'Returned', 'Paid to supplier', 'Owed now', 'Overdue now'], rows: body, money: [1, 2, 3, 4, 5, 6],
    foot: ['Total', ...[1, 2, 3, 4, 5, 6].map((i) => r2(body.reduce((t, r) => t + Number(r[i]), 0)))] }];
}

/** GST paid on purchase bills: by month (less GST on returns), by rate and by supplier. */
export async function gstSummary(enterpriseId: string, from: string, to: string, bu: string | null): Promise<Table[]> {
  const buF = bu ? sql`and f.business_unit_id = ${bu}` : sql``;
  const months = monthsBetween(from, to);
  const bills = await sql`select to_char(f.txn_date, 'YYYY-MM') m, count(*)::int n, sum(coalesce(f.taxable_amount, f.amount)) taxable, sum(coalesce(f.cgst_amount, 0)) cgst,
      sum(coalesce(f.sgst_amount, 0)) sgst, sum(coalesce(f.igst_amount, 0)) igst, sum(f.amount) total
    from finance_txn f where f.enterprise_id = ${enterpriseId} and f.category_code = 'INVENTORY_PURCHASE' and f.txn_date between ${from} and ${to} ${buF} group by 1`;
  // GST on items sent back: the return value includes GST at the rate of the purchase line
  const rets = await sql`select to_char(r.return_date, 'YYYY-MM') m, sum(l.quantity * l.unit_cost - l.quantity * l.unit_cost / (1 + coalesce(pl.gst_rate, 0) / 100)) gst
    from purchase_return r join purchase_return_line l on l.return_id = r.id join finance_txn f on f.id = r.purchase_txn_id
    left join lateral (select gst_rate from stock_txn t where t.finance_txn_id = f.id and t.item_id = l.item_id and t.txn_type_code = 'RECEIPT' limit 1) pl on true
    where r.enterprise_id = ${enterpriseId} and r.return_date between ${from} and ${to} ${buF} group by 1`;
  const byMonth = months.map((m) => {
    const b = bills.find((x) => x.m === m), rg = Number(rets.find((x) => x.m === m)?.gst ?? 0);
    const gst = Number(b?.cgst ?? 0) + Number(b?.sgst ?? 0) + Number(b?.igst ?? 0);
    return [monthLabel(m), b?.n ?? 0, r2(b?.taxable), r2(b?.cgst), r2(b?.sgst), r2(b?.igst), r2(gst), r2(-rg), r2(gst - rg), r2(b?.total)];
  }).filter((r) => r[1] !== 0 || r[7] !== 0);
  const sumCol = (rows: (string | number)[][], i: number) => r2(rows.reduce((t, r) => t + Number(r[i]), 0));
  const t1: Table = { title: 'GST on purchases by month', head: ['Month', 'Bills', 'Taxable value', 'CGST', 'SGST', 'IGST', 'GST on bills', 'GST on returns', 'Net GST', 'Bill total'],
    rows: byMonth, money: [2, 3, 4, 5, 6, 7, 8, 9], foot: ['Total', byMonth.reduce((t, r) => t + Number(r[1]), 0), ...[2, 3, 4, 5, 6, 7, 8, 9].map((i) => sumCol(byMonth, i))] };
  // purchase lines = stock items + service / charge lines
  const lines = sql`(select f.id fid, f.txn_date, f.business_unit_id, f.enterprise_id, t.hsn_code code, coalesce(t.gst_rate, 0) rate, t.quantity qty, t.quantity * coalesce(t.base_cost, t.unit_price) taxable, coalesce(t.gst_amount, 0) gst
      from stock_txn t join finance_txn f on f.id = t.finance_txn_id where t.txn_type_code = 'RECEIPT' and f.category_code = 'INVENTORY_PURCHASE'
    union all select f.id, f.txn_date, f.business_unit_id, f.enterprise_id, c.sac_code, c.gst_rate, c.quantity, c.quantity * c.unit_amount, c.gst_amount
      from purchase_charge_line c join finance_txn f on f.id = c.finance_txn_id)`;
  const rates = await sql`select l.rate, sum(l.taxable) taxable, sum(l.gst) gst from ${lines} l
    where l.enterprise_id = ${enterpriseId} and l.txn_date between ${from} and ${to} ${bu ? sql`and l.business_unit_id = ${bu}` : sql``} group by 1 order by 1`;
  const rRows = rates.map((r) => [`${Number(r.rate)}%`, r2(r.taxable), r2(r.gst), r2(Number(r.taxable) + Number(r.gst))]);
  const t2: Table = { title: 'By GST rate', head: ['Rate', 'Taxable value', 'GST', 'Total'], rows: rRows, money: [1, 2, 3], foot: ['Total', sumCol(rRows, 1), sumCol(rRows, 2), sumCol(rRows, 3)] };
  const sups = await sql`select coalesce(s.name, f.supplier_name, 'No supplier') name, s.gstin, count(*)::int n, sum(coalesce(f.taxable_amount, f.amount)) taxable,
      sum(coalesce(f.cgst_amount, 0) + coalesce(f.sgst_amount, 0) + coalesce(f.igst_amount, 0)) gst, sum(f.amount) total
    from finance_txn f left join customer s on s.id = f.supplier_id where f.enterprise_id = ${enterpriseId} and f.category_code = 'INVENTORY_PURCHASE' and f.txn_date between ${from} and ${to} ${buF}
    group by 1, 2 order by gst desc, 1`;
  const sRows = sups.map((s) => [String(s.name), s.gstin ?? '—', s.n, r2(s.taxable), r2(s.gst), r2(s.total)]);
  const t3: Table = { title: 'By supplier', head: ['Supplier', 'GSTIN', 'Bills', 'Taxable value', 'GST', 'Total'], rows: sRows, money: [3, 4, 5], foot: ['Total', '', sRows.reduce((t, r) => t + Number(r[2]), 0), sumCol(sRows, 3), sumCol(sRows, 4), sumCol(sRows, 5)] };
  const hsn = await sql`select coalesce(l.code, '—') hsn, l.rate, sum(l.qty) qty, sum(l.taxable) taxable, sum(l.gst) gst from ${lines} l
    where l.enterprise_id = ${enterpriseId} and l.txn_date between ${from} and ${to} ${bu ? sql`and l.business_unit_id = ${bu}` : sql``} group by 1, 2 order by 1, 2`;
  const hRows = hsn.map((h) => [String(h.hsn), `${Number(h.rate)}%`, r2(h.qty), r2(h.taxable), r2(h.gst), r2(Number(h.taxable) + Number(h.gst))]);
  const t4: Table = { title: 'HSN / SAC summary', head: ['HSN / SAC', 'Rate', 'Quantity', 'Taxable value', 'GST', 'Total'], rows: hRows, money: [3, 4, 5],
    foot: ['Total', '', r2(hRows.reduce((t, r) => t + Number(r[2]), 0)), sumCol(hRows, 3), sumCol(hRows, 4), sumCol(hRows, 5)] };
  return [t1, t2, t4, t3];
}

export async function buildReport(tab: string, enterpriseId: string, from: string, to: string, bu: string | null) {
  if (tab === 'stock') return stockValuation(enterpriseId, bu);
  if (tab === 'suppliers') return supplierSummary(enterpriseId, from, to, bu);
  if (tab === 'gst') return gstSummary(enterpriseId, from, to, bu);
  return profitAndLoss(enterpriseId, from, to, bu);
}

/** CSV that Excel opens (UTF-8 with BOM). */
export function toCsv(tables: Table[], heading: string) {
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const out: string[] = [esc(heading), ''];
  for (const t of tables) {
    out.push(esc(t.title), t.head.map(esc).join(','));
    for (const r of t.rows) out.push(r.map(esc).join(','));
    if (t.foot) out.push(t.foot.map(esc).join(','));
    out.push('');
  }
  return '﻿' + out.join('\r\n');
}
