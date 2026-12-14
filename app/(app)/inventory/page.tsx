import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { lk, lookupOptions } from '@/lib/lookups';
import { money } from '@/lib/util';
import { PageHeader, Flash, Field, Select, Back, Badge, Empty, type SP, s } from '@/components/ui';
import { saveItem, saveOrDelete } from './actions';
import { AdditionalFields, AdditionalValues } from '@/components/AdditionalFields';
import { RequiredMarks } from '@/components/RequiredMarks';
import { ConfirmButton } from '@/components/client';
import { previewCode } from '@/lib/structureCodes';

export default async function Inventory({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_INVENTORY_ITEM_PRV');
  const sp = await searchParams;
  const asOf = await getAsOf();
  const L = await lk();
  const bus = await refOptions('business-units', u.enterpriseId, asOf);
  const items = await sql`select i.*, coalesce((select json_object_agg(business_unit_id, q) from (select business_unit_id, sum(quantity) q from stock_txn t where t.item_id = i.id group by 1) x), '{}') stock
    from item i where enterprise_id = ${u.enterpriseId} order by category_code, name, size_label`;
  const editing = items.find((i) => String(i.id) === s(sp.edit));
  const canEdit = can(u, 'CD_INVENTORY_ITEM_PRV', 'WRITE');
  const stockOf = (i: Record<string, any>) => Object.values(i.stock as Record<string, number>).reduce((a, b) => a + Number(b), 0);
  const [cats, uoms] = [await lookupOptions('ITEM_CATEGORY', asOf), await lookupOptions('UOM', asOf)];
  const nextCode = await previewCode(u.enterpriseId, 'items');
  const autoCode = nextCode !== null;
  return (
    <div className="max-w-7xl">
      <PageHeader title="Items & Stock" subtitle="Stock on hand per branch. Rows in red are at or below the reorder level." />
      <Flash sp={sp} />
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Code</th><th>Item</th><th>Category</th><th>Size</th><th>For Sale</th><th className="text-right">Price</th>{bus.map((b) => <th key={b.value} className="text-right">{b.label}</th>)}<th className="text-right">Total</th><th></th></tr></thead>
          <tbody>{items.map((i) => {
            const total = Object.values(i.stock as Record<string, number>).reduce((a, b) => a + Number(b), 0);
            return (
              <tr key={i.id} className={i.active_flag === 'N' ? 'opacity-50' : ''}>
                <td className="font-mono text-xs">{i.code}</td><td>{i.name}<AdditionalValues enterpriseId={u.enterpriseId} context="ITEM" attributes={i.attributes} /></td><td>{L('ITEM_CATEGORY', i.category_code)}</td><td>{i.size_label}{i.hsn_code && <div className="font-mono text-[11px] text-slate-500">HSN {i.hsn_code}</div>}</td><td>{i.for_sale_flag === 'Y' ? <Badge color="blue">For sale</Badge> : <Badge color="purple">Not for sale · Item Pass</Badge>}</td><td className="text-right">{money(i.unit_price)}</td>
                {bus.map((b) => { const q = Number(i.stock[b.value] ?? 0); return <td key={b.value} className={`text-right ${q <= Number(i.reorder_level) ? 'font-bold text-red-700' : ''}`}>{q}</td>; })}
                <td className="text-right font-semibold">{total}</td>
                <td>{canEdit && <a href={`?edit=${i.id}#item`} className="btn btn-sm">Edit</a>}</td>
              </tr>);
          })}</tbody>
        </table>
        {!items.length && <Empty />}
      </div>
      {canEdit && (
        <form id="item" key={editing?.id ?? 'new'} action={editing ? saveOrDelete.bind(null, String(editing.id)) : saveItem.bind(null, null)} className="card">
          <Back to="/inventory" />
          <h2 className="h2">{editing ? `Edit ${editing.code}` : 'New Item'}</h2>
          <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-9">
            {editing ? <Field label="Code"><input name="code" defaultValue={editing.code} className="input uppercase" readOnly={autoCode} title={autoCode ? 'Generated code – it does not change' : undefined} /></Field>
              : autoCode ? <Field label="Code" help="Generated (Enterprise › Code Generation)"><input value={nextCode ?? ''} readOnly className="input bg-slate-50 font-mono" aria-label="Next item code" /></Field>
              : <Field label="Code *"><input name="code" className="input uppercase" required /></Field>}
            <Field label="Name *" className="sm:col-span-2"><input name="name" defaultValue={editing?.name} className="input" required /></Field>
            <Field label="Category *"><Select name="category_code" options={cats} value={editing?.category_code} required /></Field>
            <Field label="Size / Variant"><input name="size_label" defaultValue={editing?.size_label ?? ''} className="input" /></Field>
            <Field label="HSN / SAC" help="4–8 digits"><input name="hsn_code" defaultValue={editing?.hsn_code ?? ''} maxLength={8} inputMode="numeric" className="input font-mono" /></Field>
            <Field label="UOM"><Select name="uom_code" options={uoms} value={editing?.uom_code ?? 'EA'} empty={false} /></Field>
            <Field label="Sale Price"><input name="unit_price" type="number" step="0.01" defaultValue={editing?.unit_price ?? ''} className="input" /></Field>
            <Field label="Reorder Level"><input name="reorder_level" type="number" defaultValue={editing?.reorder_level ?? 5} className="input" /></Field>
            <Field label="For Sale *" help="No = lent to staff on an Item Pass"><select name="for_sale_flag" defaultValue={editing?.for_sale_flag ?? 'Y'} className="input"><option value="Y">Yes</option><option value="N">No</option></select></Field>
            <Field label="Active"><select name="active_flag" defaultValue={editing?.active_flag ?? 'Y'} className="input"><option value="Y">Yes</option><option value="N">No</option></select></Field>
            <AdditionalFields enterpriseId={u.enterpriseId} context="ITEM" attributes={editing?.attributes} dateField="_none" />
            <RequiredMarks enterpriseId={u.enterpriseId} page="ITEM" />
          </div>
          <div className="mt-3 flex gap-2"><button className="btn btn-primary">{editing ? 'Save' : 'Create'}</button>{editing && <a className="btn" href="/inventory">Cancel</a>}
            {editing && <ConfirmButton className="btn btn-danger ml-auto" name="_del" value="1" message={`Delete ${editing.name} (${editing.code})?${stockOf(editing) ? ` Its ${stockOf(editing)} in stock are removed with it.` : ''} Items with sales, hand-overs, requests or purchases cannot be deleted – set Active to No instead.`}>Delete Item</ConfirmButton>}</div>
          {!editing && (
            <div className="mt-3 grid gap-3 border-t border-black/10 pt-3 sm:grid-cols-4">
              <Field label="Opening Quantity" help="Stock on hand now (0 = none yet)"><input name="opening_qty" type="number" min={0} step="1" defaultValue={0} className="input" /></Field>
              <Field label="At Business Unit" help="Required when the quantity is more than 0"><Select name="opening_bu" options={bus} value={bus.length === 1 ? bus[0].value : null} empty="Select…" /></Field>
              <p className="muted self-end sm:col-span-2">Recorded as a Stock Receipt. More stock, or stock at other branches, is added in Inventory › Stock Entry.</p>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
