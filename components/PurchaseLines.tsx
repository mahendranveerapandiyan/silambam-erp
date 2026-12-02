'use client';
import { useState } from 'react';

type Item = { value: string; label: string; cost: number };
type Opt = { value: string; label: string };

/** Lines of an inventory purchase: an existing item or a new one, quantity and unit cost; shows the total. */
export function PurchaseLines({ items, categories }: { items: Item[]; categories: Opt[] }) {
  const [rows, setRows] = useState([{ k: 1, item: '', qty: 1, cost: 0 }]);
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  const total = rows.reduce((t, r) => t + (Number(r.qty) || 0) * (Number(r.cost) || 0), 0);
  return (
    <div>
      <div className="space-y-2">{rows.map((r, i) => (
        <div key={r.k} className="rounded-md border border-slate-200 p-2" data-purchase-line>
          <div className="grid items-end gap-2 sm:grid-cols-12">
            <label className="sm:col-span-6"><span className="label">Item *</span>
              <select name="p_item" value={r.item} required className="input" aria-label={`Item ${i + 1}`}
                onChange={(e) => { const it = items.find((x) => x.value === e.target.value); set(r.k, { item: e.target.value, cost: it ? it.cost : r.cost }); }}>
                <option value="">Select item…</option>
                <option value="NEW">+ New item (adds it to Inventory)</option>
                {items.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select></label>
            <label className="sm:col-span-2"><span className="label">Quantity *</span><input name="p_qty" type="number" min={1} step={1} value={r.qty} required className="input" onChange={(e) => set(r.k, { qty: Number(e.target.value) })} /></label>
            <label className="sm:col-span-2"><span className="label">Unit cost *</span><input name="p_cost" type="number" min={0} step="0.01" value={r.cost} required className="input" onChange={(e) => set(r.k, { cost: Number(e.target.value) })} /></label>
            <div className="text-right text-sm sm:col-span-1">₹{((Number(r.qty) || 0) * (Number(r.cost) || 0)).toLocaleString('en-IN')}</div>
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
      <div className="mt-2 flex items-center justify-between">
        <button type="button" className="btn btn-sm" onClick={() => setRows([...rows, { k: Math.max(...rows.map((x) => x.k)) + 1, item: '', qty: 1, cost: 0 }])}>+ Add another item</button>
        <div className="text-lg font-semibold" data-purchase-total>Total ₹{total.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</div>
      </div>
    </div>
  );
}
