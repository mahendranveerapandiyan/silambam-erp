'use client';
import { useState } from 'react';

type Item = { value: string; label: string; cost: number; gst: number; hsn: string };
type Opt = { value: string; label: string };

export const GST_RATES = [0, 5, 12, 18, 28];
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lines of an inventory purchase: item (existing or new), quantity, cost before GST and GST rate; taxable, GST and total. */
export function PurchaseLines({ items, categories, charges = [] }: { items: Item[]; categories: Opt[]; charges?: { value: string; label: string; sac: string }[] }) {
  const [rows, setRows] = useState([{ k: 1, item: '', qty: 1, cost: 0, gst: 0, hsn: '' }]);
  const [type, setType] = useState('CGST_SGST');
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  const taxable = (r: (typeof rows)[number]) => r2((Number(r.qty) || 0) * (Number(r.cost) || 0));
  const lineTax = (r: (typeof rows)[number]) => r2(taxable(r) * (Number(r.gst) || 0) / 100);
  const tTaxable = r2(rows.reduce((t, r) => t + taxable(r), 0));
  const tGst = r2(rows.reduce((t, r) => t + lineTax(r), 0));
  const half = r2(tGst / 2);
  const tax = type === 'IGST' ? 'IGST' : 'CGST + SGST';
  return (
    <div>
      {/* chosen first: it applies to every line and names the tax columns */}
      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-sky-200 bg-sky-50 p-2" data-gst-type>
        <span className="text-sm font-semibold">GST type for this bill *</span>
        {[['CGST_SGST', 'CGST + SGST (supplier in the same state)'], ['IGST', 'IGST (supplier in another state)']].map(([v, l]) => (
          <label key={v} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${type === v ? 'border-sky-600 bg-white font-semibold text-sky-800' : 'border-slate-300 bg-white'}`}>
            <input type="radio" name="gst_type" value={v} checked={type === v} onChange={() => setType(v)} className="sr-only" />{l}</label>))}
      </div>
      <div className="space-y-2">{rows.map((r, i) => (
        <div key={r.k} className="rounded-md border border-slate-200 p-2" data-purchase-line>
          <div className="grid items-end gap-2 sm:grid-cols-12">
            <label className="sm:col-span-3"><span className="label">Item *</span>
              <select name="p_item" value={r.item} required className="input" aria-label={`Item ${i + 1}`}
                onChange={(e) => { const v = e.target.value; const it = items.find((x) => x.value === v); const ch = charges.find((x) => `SVC:${x.value}` === v);
                  set(r.k, ch ? { item: v, qty: 1, hsn: ch.sac } : { item: v, cost: it ? it.cost : r.cost, gst: it ? it.gst : r.gst, hsn: it ? it.hsn : '' }); }}>
                <option value="">Select item…</option>
                <option value="NEW">+ New item (adds it to Inventory)</option>
                <optgroup label="Stock items">{items.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</optgroup>
                {charges.length > 0 && <optgroup label="Services / charges – not added to stock">{charges.map((x) => <option key={x.value} value={`SVC:${x.value}`}>{x.label}</option>)}</optgroup>}
              </select>{r.item.startsWith('SVC:') && <span className="mt-0.5 block text-xs text-amber-700">Service – part of the bill, not added to stock</span>}</label>
            <label className="sm:col-span-1"><span className="label">{r.item.startsWith('SVC:') ? 'SAC' : 'HSN / SAC'}</span><input name="p_hsn" value={r.hsn} maxLength={8} inputMode="numeric" className="input font-mono" aria-label={`HSN ${i + 1}`} onChange={(e) => set(r.k, { hsn: e.target.value.replace(/\D/g, '') })} /></label>
            <label className="sm:col-span-1"><span className="label">Qty *</span><input name="p_qty" type="number" min={1} step={1} value={r.qty} required className="input" onChange={(e) => set(r.k, { qty: Number(e.target.value) })} /></label>
            <label className="sm:col-span-2"><span className="label" data-cost-heading>{r.item.startsWith('SVC:') ? 'Amount' : 'Unit cost'} (before {tax}) *</span><input name="p_cost" type="number" min={0} step="0.01" value={r.cost} required className="input" onChange={(e) => set(r.k, { cost: Number(e.target.value) })} /></label>
            <label className="sm:col-span-1"><span className="label" data-rate-heading>{tax} %</span>
              <select name="p_gst" value={r.gst} className="input" aria-label={`${tax} rate ${i + 1}`} onChange={(e) => set(r.k, { gst: Number(e.target.value) })}>{GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}</select></label>
            <div className="text-right text-sm sm:col-span-3" data-line-amount>
              <div>{inr(taxable(r))}</div>{lineTax(r) > 0 && <div className="text-xs text-slate-500">+ {tax} {inr(lineTax(r))} = <b>{inr(taxable(r) + lineTax(r))}</b></div>}
            </div>
            <div className="sm:col-span-1">{rows.length > 1 && <button type="button" className="btn btn-sm" aria-label="Remove line" onClick={() => setRows(rows.filter((x) => x.k !== r.k))}>✕</button>}</div>
          </div>
          {/* service description – always posted so every line keeps the same field positions */}
          <div className={`mt-2 ${r.item.startsWith('SVC:') ? '' : 'hidden'}`}>
            <label className="block"><span className="label">Description{r.item === 'SVC:OTHER' ? ' *' : ''}</span><input name="p_svc_desc" required={r.item === 'SVC:OTHER'} className="input" placeholder="e.g. Transport from Sivakasi, 2 trips" /></label>
          </div>
          {/* new item details – always posted so every line keeps the same field positions */}
          <div className={`mt-2 grid gap-2 rounded bg-sky-50 p-2 sm:grid-cols-4 ${r.item === 'NEW' ? '' : 'hidden'}`}>
            <label><span className="label">New item name *</span><input name="p_new_name" required={r.item === 'NEW'} className="input" /></label>
            <label><span className="label">Category *</span><select name="p_new_cat" required={r.item === 'NEW'} className="input" defaultValue=""><option value="">Select…</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
            <label><span className="label">For sale</span><select name="p_new_sale" className="input" defaultValue="Y"><option value="Y">Yes</option><option value="N">No – Item Pass</option></select></label>
            <label><span className="label">Sale price</span><input name="p_new_price" type="number" min={0} step="0.01" className="input" placeholder="0" /></label>
          </div>
        </div>
      ))}</div>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <button type="button" className="btn btn-sm" onClick={() => setRows([...rows, { k: Math.max(...rows.map((x) => x.k)) + 1, item: '', qty: 1, cost: 0, gst: rows[rows.length - 1]?.gst ?? 0, hsn: '' }])}>+ Add another item</button>
        <div className="min-w-[18rem] rounded-md border border-slate-200 p-2 text-sm" data-purchase-total>
          <div className="flex justify-between"><span>Taxable value</span><span>{inr(tTaxable)}</span></div>
          {type === 'CGST_SGST'
            ? <><div className="flex justify-between"><span>CGST</span><span>{inr(half)}</span></div><div className="flex justify-between"><span>SGST</span><span>{inr(r2(tGst - half))}</span></div></>
            : <div className="flex justify-between"><span>IGST</span><span>{inr(tGst)}</span></div>}
          <div className="mt-1 flex justify-between border-t pt-1 text-base font-semibold"><span>Bill total</span><span>{inr(r2(tTaxable + tGst))}</span></div>
        </div>
      </div>
    </div>
  );
}
