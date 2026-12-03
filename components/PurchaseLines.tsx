'use client';
import { useState } from 'react';

type Item = { value: string; label: string; cost: number; gst: number; hsn: string };
type Opt = { value: string; label: string };

export const GST_RATES = [0, 5, 12, 18, 28];
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lines of an inventory purchase: item (existing or new), quantity, cost before GST and GST rate; taxable, GST and total. */
export function PurchaseLines({ items, categories }: { items: Item[]; categories: Opt[] }) {
  const [rows, setRows] = useState([{ k: 1, item: '', qty: 1, cost: 0, gst: 0, hsn: '' }]);
  const [type, setType] = useState('CGST_SGST');
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  const taxable = (r: (typeof rows)[number]) => r2((Number(r.qty) || 0) * (Number(r.cost) || 0));
  const tax = (r: (typeof rows)[number]) => r2(taxable(r) * (Number(r.gst) || 0) / 100);
  const tTaxable = r2(rows.reduce((t, r) => t + taxable(r), 0));
  const tGst = r2(rows.reduce((t, r) => t + tax(r), 0));
  const half = r2(tGst / 2);
  return (
    <div>
      <div className="space-y-2">{rows.map((r, i) => (
        <div key={r.k} className="rounded-md border border-slate-200 p-2" data-purchase-line>
          <div className="grid items-end gap-2 sm:grid-cols-12">
            <label className="sm:col-span-3"><span className="label">Item *</span>
              <select name="p_item" value={r.item} required className="input" aria-label={`Item ${i + 1}`}
                onChange={(e) => { const it = items.find((x) => x.value === e.target.value); set(r.k, { item: e.target.value, cost: it ? it.cost : r.cost, gst: it ? it.gst : r.gst, hsn: it ? it.hsn : '' }); }}>
                <option value="">Select item…</option>
                <option value="NEW">+ New item (adds it to Inventory)</option>
                {items.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select></label>
            <label className="sm:col-span-1"><span className="label">HSN / SAC</span><input name="p_hsn" value={r.hsn} maxLength={8} inputMode="numeric" className="input font-mono" aria-label={`HSN ${i + 1}`} onChange={(e) => set(r.k, { hsn: e.target.value.replace(/\D/g, '') })} /></label>
            <label className="sm:col-span-1"><span className="label">Qty *</span><input name="p_qty" type="number" min={1} step={1} value={r.qty} required className="input" onChange={(e) => set(r.k, { qty: Number(e.target.value) })} /></label>
            <label className="sm:col-span-2"><span className="label">Unit cost (before GST) *</span><input name="p_cost" type="number" min={0} step="0.01" value={r.cost} required className="input" onChange={(e) => set(r.k, { cost: Number(e.target.value) })} /></label>
            <label className="sm:col-span-1"><span className="label">GST %</span>
              <select name="p_gst" value={r.gst} className="input" aria-label={`GST ${i + 1}`} onChange={(e) => set(r.k, { gst: Number(e.target.value) })}>{GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}</select></label>
            <div className="text-right text-sm sm:col-span-3" data-line-amount>
              <div>{inr(taxable(r))}</div>{tax(r) > 0 && <div className="text-xs text-slate-500">+ GST {inr(tax(r))} = <b>{inr(taxable(r) + tax(r))}</b></div>}
            </div>
            <div className="sm:col-span-1">{rows.length > 1 && <button type="button" className="btn btn-sm" aria-label="Remove line" onClick={() => setRows(rows.filter((x) => x.k !== r.k))}>✕</button>}</div>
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
          <label className="mb-1 flex items-center justify-between gap-2"><span className="text-slate-500">GST type</span>
            <select name="gst_type" value={type} onChange={(e) => setType(e.target.value)} className="input w-auto py-1 text-sm"><option value="CGST_SGST">CGST + SGST (same state)</option><option value="IGST">IGST (other state)</option></select></label>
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
