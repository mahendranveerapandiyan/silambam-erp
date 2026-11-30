'use client';
import { useState } from 'react';

type Opt = { value: string; label: string; forSale: boolean; stock: number };

/** Item request lines: item (LOV) + quantity, add / remove rows. Shows whether an item is for sale (purchase) or on pass. */
export function ItemLines({ items, today, maxDays }: { items: Opt[]; today: string; maxDays?: number | null }) {
  const [rows, setRows] = useState<{ k: number; item: string }[]>([{ k: 1, item: '' }]);
  const byId = new Map(items.map((i) => [i.value, i]));
  const anyPass = rows.some((r) => r.item && !byId.get(r.item)?.forSale);
  return (
    <div>
      <table className="tbl">
        <thead><tr><th>Item *</th><th className="w-28">Quantity *</th><th>Type</th><th className="text-right">In stock</th><th></th></tr></thead>
        <tbody>{rows.map((r, i) => {
          const it = byId.get(r.item);
          return (
            <tr key={r.k}>
              <td><select name="line_item" value={r.item} required aria-label={`Item ${i + 1}`} className="input" onChange={(e) => setRows(rows.map((x) => (x.k === r.k ? { ...x, item: e.target.value } : x)))}>
                <option value="">Select item…</option>
                <optgroup label="Not for sale – Item Pass (lent, to be surrendered)">{items.filter((x) => !x.forSale).map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</optgroup>
                <optgroup label="For sale – Internal Purchase">{items.filter((x) => x.forSale).map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</optgroup>
              </select></td>
              <td><input name="line_qty" type="number" min={1} step={1} defaultValue={1} required aria-label={`Quantity ${i + 1}`} className="input" /></td>
              <td className="text-xs">{it ? (it.forSale ? <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800">Internal Purchase</span> : <span className="rounded bg-purple-100 px-1.5 py-0.5 text-purple-800">Item Pass</span>) : '—'}</td>
              <td className={`text-right ${it && it.stock <= 0 ? 'font-semibold text-red-700' : ''}`}>{it ? it.stock : ''}</td>
              <td>{rows.length > 1 && <button type="button" className="btn btn-sm" onClick={() => setRows(rows.filter((x) => x.k !== r.k))} aria-label="Remove item">✕</button>}</td>
            </tr>);
        })}</tbody>
      </table>
      <button type="button" className="btn btn-sm mt-2" onClick={() => setRows([...rows, { k: Math.max(...rows.map((x) => x.k)) + 1, item: '' }])}>+ Add another item</button>
      <p className={`mt-2 text-xs ${anyPass ? 'text-purple-800' : 'text-slate-500'}`}>{anyPass ? 'Item Pass items are lent to you: From and To dates are required and you surrender them to the item incharge by the To date.' : 'Items not for sale are lent on an Item Pass (dates required); items for sale are an Internal Purchase Request.'}</p>
      <div className={`mt-3 grid gap-3 sm:grid-cols-3 ${anyPass ? '' : 'opacity-60'}`}>
        <label className="block"><span className="label">From date (Item Pass){anyPass && ' *'}</span><input type="date" name="from_date" min={today} required={anyPass} className="input" /></label>
        <label className="block"><span className="label">To date (Item Pass){anyPass && ' *'}</span><input type="date" name="to_date" min={today} required={anyPass} className="input" />
          <span className="mt-0.5 block text-xs text-slate-500">{maxDays ? `At most ${maxDays} day(s)` : 'The day you surrender the items'}</span></label>
      </div>
    </div>
  );
}
