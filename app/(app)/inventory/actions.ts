'use server';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj, todayISO } from '@/lib/util';
import { addDemand } from '@/lib/fees';
import { assertStudentAccess } from '@/lib/scope';
import { academicYearOn } from '@/lib/people';
import { codeRule, takeCode } from '@/lib/structureCodes';
import { alertLowStock, stockBefore } from '@/lib/itemRequests';
import { assertFinanceOpen } from '@/lib/financeLock';

export async function saveItem(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_INVENTORY_ITEM_PRV', 'WRITE');
  await act(backOf(fd, '/inventory'), async () => {
    const o = formObj(fd);
    if (!o.name || !o.category_code) throw new Error('Name and category are required');
    await enforceRequired(u.enterpriseId, 'ITEM', fd);
    const [prev] = id ? await sql`select attributes from item where id = ${id} and enterprise_id = ${u.enterpriseId}` : [];
    const attributes = await parseAttributes(u.enterpriseId, 'ITEM', fd, prev?.attributes ?? {});
    if (o.hsn_code && !/^[0-9]{4}([0-9]{2}){0,2}$/.test(o.hsn_code)) throw new Error('HSN / SAC code is 4, 6 or 8 digits');
    const auto = !id && (await codeRule(u.enterpriseId, 'items'))?.method_code === 'AUTO';
    const openQty = id ? 0 : Number(o.opening_qty || 0);
    if (!Number.isFinite(openQty) || openQty < 0) throw new Error('Opening quantity cannot be negative');
    if (openQty > 0 && !o.opening_bu) throw new Error('Choose the business unit that holds the opening quantity');
    if (openQty > 0) { const [b] = await sql`select 1 from business_unit where id = ${o.opening_bu} and enterprise_id = ${u.enterpriseId}`; if (!b) throw new Error('Business unit not found'); }
    if (!auto && !o.code) throw new Error('Code is required (Enterprise › Code Generation sets item codes to Manual)');
    const v = { code: (o.code ?? '').toUpperCase(), name: o.name, category_code: o.category_code, size_label: o.size_label, hsn_code: o.hsn_code ?? null, uom_code: o.uom_code ?? 'EA',
      unit_price: Number(o.unit_price || 0), reorder_level: Number(o.reorder_level || 0), active_flag: o.active_flag === 'N' ? 'N' : 'Y', for_sale_flag: o.for_sale_flag === 'N' ? 'N' : 'Y', attributes: attributes as any };
    if (id) {
      // the code of an existing item stays as it is
      const { code: _keep, ...rest } = v;
      await sql`update item set ${sql({ ...rest, ...(o.code ? { code: v.code } : {}), last_updated_by: u.username, last_update_date: new Date() })} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    } else await sql.begin(async (tx) => {
      if (auto) v.code = (await takeCode(tx, u.enterpriseId, 'items'))!;
      const [dup] = await tx`select 1 from item where enterprise_id = ${u.enterpriseId} and upper(code) = ${v.code}`;
      if (dup) throw new Error(`Item code ${v.code} is already used`);
      const [it] = await tx`insert into item ${tx({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })} returning id`;
      if (openQty > 0) await tx`insert into stock_txn ${tx({ item_id: it.id, business_unit_id: o.opening_bu, txn_date: todayISO(), txn_type_code: 'RECEIPT', quantity: openQty,
        unit_price: v.unit_price || null, reference: 'Opening stock', created_by: u.username })}`;
    });
    return { to: '/inventory', msg: `${o.name} item has been ${id ? 'updated' : `created with code ${v.code}${openQty > 0 ? ` and ${openQty} in stock` : ''}`}.` };
  });
}

export async function stockEntry(fd: FormData) {
  const u = await requirePriv('CD_STOCK_ENTRY_PRV', 'WRITE');
  await act(backOf(fd, '/inventory/stock'), async () => {
    const o = formObj(fd);
    if (!o.item_id || !o.business_unit_id || !o.txn_type_code || !o.quantity) throw new Error('Item, branch, type and quantity are required');
    let q = Number(o.quantity);
    if (!q) throw new Error('Quantity cannot be zero');
    if (o.txn_type_code === 'RECEIPT' || o.txn_type_code === 'RETURN') q = Math.abs(q);
    if (o.txn_type_code === 'SALE') throw new Error('Use “Sell to Student” for sales');
    if (q < 0) {
      const [s] = await sql`select coalesce(sum(quantity),0) q from stock_txn where item_id = ${o.item_id} and business_unit_id = ${o.business_unit_id}`;
      if (Number(s.q) + q < 0) throw new Error(`Only ${s.q} in stock at this branch`);
    }
    const before = await stockBefore(sql, String(o.business_unit_id), [String(o.item_id)]);
    await sql`insert into stock_txn ${sql({ item_id: o.item_id, business_unit_id: o.business_unit_id, txn_date: o.txn_date ?? todayISO(), txn_type_code: o.txn_type_code,
      quantity: q, unit_price: o.unit_price ? Number(o.unit_price) : null, reference: o.reference, remarks: o.remarks, created_by: u.username })}`;
    if (q < 0) await alertLowStock(sql, u.enterpriseId, String(o.business_unit_id), before, u.displayName);
    return { msg: 'The stock has been updated.' };
  });
}

/** Sale to a student: reduces branch stock and adds the amount to the student's fee page. */
/**
 * Sell items to a student (amount added to their fee page), a staff member or
 * anyone else (paid at once and recorded as income). Stock is reduced at the
 * buyer's business unit (students, staff) or the chosen one.
 */
export async function sellItems(fd: FormData) {
  const buyer = formObj(fd).buyer_type ?? 'STUDENT';
  if (buyer === 'STUDENT') return sellToStudent(fd);
  return sellToOthers(fd, buyer === 'STAFF' ? 'STAFF' : 'OTHER');
}

async function sellToStudent(fd: FormData) {
  const u = await requirePriv('CD_INVENTORY_SALE_PRV', 'WRITE');
  await act(backOf(fd, '/inventory/sale'), async () => {
    const o = formObj(fd);
    const date = o.txn_date ?? todayISO();
    if (!o.student_number) throw new Error('Student number is required');
    const [st] = await sql`select a.id, a.person_id, af.business_unit_id from assignment a
      join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
      where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STUDENT' and upper(a.assignment_number) = upper(${o.student_number})`;
    if (!st) throw new Error(`No active student with number ${o.student_number}`);
    await assertStudentAccess(u, st.person_id, date);
    const lines = [0, 1, 2, 3, 4].map((i) => ({ item: o[`item_${i}`], qty: Number(o[`qty_${i}`] || 0) })).filter((l) => l.item && l.qty > 0);
    if (!lines.length) throw new Error('Add at least one item');
    const ay = await academicYearOn(u.enterpriseId, date);
    let total = 0;
    await sql.begin(async (tx) => {
      const before = await stockBefore(tx, String(st.business_unit_id), [...new Set(lines.map((l) => String(l.item)))]);
      for (const l of lines) {
        const [it] = await tx`select * from item where id = ${l.item}`;
        if (it?.for_sale_flag === 'N') throw new Error(`${it.name} is not for sale – staff borrow it with an Item Pass`);
        const [s] = await tx`select coalesce(sum(quantity),0) q from stock_txn where item_id = ${l.item} and business_unit_id = ${st.business_unit_id}`;
        if (Number(s.q) < l.qty) throw new Error(`${it.name}${it.size_label ? ' (' + it.size_label + ')' : ''}: only ${s.q} in stock at the student's branch`);
        const amount = Number(it.unit_price) * l.qty;
        const did = await addDemand(tx, { enterpriseId: u.enterpriseId, personId: st.person_id, feeType: 'INVENTORY',
          description: `${it.name}${it.size_label ? ' (' + it.size_label + ')' : ''} × ${l.qty}`, amount, dueDate: date, by: u.username,
          sourceType: 'SALE', ayId: ay?.id, buId: st.business_unit_id, assignmentId: st.id });
        await tx`insert into stock_txn ${tx({ item_id: l.item, business_unit_id: st.business_unit_id, txn_date: date, txn_type_code: 'SALE', quantity: -l.qty,
          unit_price: it.unit_price, hsn_code: it.hsn_code, person_id: st.person_id, buyer_type: 'STUDENT', fee_demand_id: did, reference: o.reference, created_by: u.username })}`;
        total += amount;
      }
      await alertLowStock(tx, u.enterpriseId, String(st.business_unit_id), before, u.displayName);
    });
    return { to: `/fees/students/${st.person_id}`, msg: `Sale of ₹${total} added to the student's fee page – mark it paid when collected` };
  });
}

async function sellToOthers(fd: FormData, buyer: 'STAFF' | 'OTHER') {
  const u = await requirePriv('CD_INVENTORY_SALE_PRV', 'WRITE');
  await act(backOf(fd, '/inventory/sale'), async () => {
    const o = formObj(fd);
    const date = o.txn_date ?? todayISO();
    if (!o.payment_mode_code) throw new Error('Choose how the buyer paid');
    await assertFinanceOpen(u, date);
    let personId: string | null = null;
    let buId = o.business_unit_id;
    let who = o.buyer_name ?? '';
    let customerId: string | null = null, newCustomer = false;
    if (buyer === 'OTHER' && o.customer_id) {
      const [c] = await sql`select id, name, phone, active_flag from customer where id = ${o.customer_id} and enterprise_id = ${u.enterpriseId}`;
      if (!c || c.active_flag !== 'Y') throw new Error('Choose an active customer');
      customerId = String(c.id); who = c.name; o.buyer_phone = c.phone;
    }
    if (buyer === 'OTHER' && !customerId && o.save_customer === 'Y') {
      // a walk-in buyer saved as an individual customer (B2C)
      if (!who.trim() || !o.buyer_phone) throw new Error('To save the buyer as a customer, enter the name and phone');
      const [dp] = await sql`select id from customer where enterprise_id = ${u.enterpriseId} and phone = ${o.buyer_phone}`;
      if (dp) customerId = String(dp.id);
      else newCustomer = true; // created with the sale, in the same transaction
    }
    if (buyer === 'STAFF') {
      if (!o.staff_number) throw new Error('Choose the staff member');
      const [sf] = await sql`select a.person_id, af.business_unit_id, a.assignment_number,
          (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) n
        from assignment a join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
        where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STAFF' and upper(a.assignment_number) = upper(${o.staff_number})`;
      if (!sf) throw new Error(`No staff member with number ${o.staff_number} on ${date}`);
      personId = String(sf.person_id);
      buId ??= String(sf.business_unit_id);
      who = `${sf.n} (${sf.assignment_number})`;
    } else if (!who.trim()) throw new Error("Enter the buyer's name");
    if (!buId) throw new Error('Choose the business unit the stock is taken from');
    const lines = [0, 1, 2, 3, 4].map((i) => ({ item: o[`item_${i}`], qty: Number(o[`qty_${i}`] || 0) })).filter((l) => l.item && l.qty > 0);
    if (!lines.length) throw new Error('Add at least one item');
    let total = 0;
    const desc: string[] = [];
    await sql.begin(async (tx) => {
      if (newCustomer) {
        const [e] = await tx`select coalesce(gst_state_code, '33') st from enterprise where id = ${u.enterpriseId}`;
        const code = (await takeCode(tx, u.enterpriseId, 'customers')) ?? `CUS-${Date.now().toString(36).toUpperCase()}`;
        const [c] = await tx`insert into customer ${tx({ enterprise_id: u.enterpriseId, code, customer_type: 'INDIVIDUAL', name: who.trim(), phone: o.buyer_phone, state_code: e.st, created_by: u.username, last_updated_by: u.username })} returning id`;
        customerId = String(c.id);
      }
      const before = await stockBefore(tx, String(buId), [...new Set(lines.map((l) => String(l.item)))]);
      const ids: string[] = [];
      for (const l of lines) {
        const [it] = await tx`select * from item where id = ${l.item} and enterprise_id = ${u.enterpriseId}`;
        if (it?.for_sale_flag === 'N') throw new Error(`${it.name} is not for sale – staff borrow it with an Item Pass`);
        if (!it) throw new Error('Item not found');
        const label = `${it.name}${it.size_label ? ' (' + it.size_label + ')' : ''}`;
        const [s] = await tx`select coalesce(sum(quantity),0) q from stock_txn where item_id = ${l.item} and business_unit_id = ${buId}`;
        if (Number(s.q) < l.qty) throw new Error(`${label}: only ${s.q} in stock at this business unit`);
        const [t] = await tx`insert into stock_txn ${tx({ item_id: l.item, business_unit_id: buId, txn_date: date, txn_type_code: 'SALE', quantity: -l.qty,
          unit_price: it.unit_price, hsn_code: it.hsn_code, person_id: personId, buyer_type: buyer, buyer_name: buyer === 'OTHER' ? who.trim() : null, buyer_phone: buyer === 'OTHER' ? o.buyer_phone : null, customer_id: customerId,
          reference: o.reference, created_by: u.username })} returning id`;
        ids.push(String(t.id));
        total += Number(it.unit_price) * l.qty;
        desc.push(`${label} × ${l.qty}`);
      }
      // paid at once: recorded as income
      const [fin] = await tx`insert into finance_txn ${tx({ enterprise_id: u.enterpriseId, business_unit_id: buId, txn_date: date, txn_kind: 'INCOME', category_code: 'INVENTORY_SALE',
        amount: total, payment_mode_code: o.payment_mode_code, customer_id: customerId, description: `Sale to ${buyer === 'STAFF' ? 'staff' : ''} ${who.trim()}: ${desc.join(', ')}`.replace('  ', ' '),
        reference: o.reference, created_by: u.username })} returning id`;
      await tx`update stock_txn set finance_txn_id = ${fin.id} where id in ${tx(ids)}`;
      await alertLowStock(tx, u.enterpriseId, String(buId), before, u.displayName);
    });
    return { msg: `Sale of ₹${total} to ${who.trim()} has been recorded and paid (${desc.join(', ')}). The amount is in Finance as income.` };
  });
}

/**
 * Delete an item that was never used: no sales, hand-overs, item requests or purchases in Finance.
 * Its own stock receipts / adjustments (e.g. the opening stock) go with it.
 */
export async function deleteItem(id: string, fd: FormData) {
  const u = await requirePriv('CD_INVENTORY_ITEM_PRV', 'WRITE');
  await act(backOf(fd, '/inventory'), async () => {
    const [it] = await sql`select * from item where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!it) throw new Error('Item not found');
    const [use] = await sql`select
        (select count(*) from stock_txn where item_id = ${id} and txn_type_code not in ('RECEIPT', 'ADJUSTMENT', 'RETURN', 'OPENING'))::int moves,
        (select count(*) from stock_txn where item_id = ${id} and finance_txn_id is not null)::int bought,
        (select count(*) from item_request_line where item_id = ${id})::int requests`;
    const why = [use.moves && `${use.moves} sale / hand-over record(s)`, use.requests && `${use.requests} item request(s)`, use.bought && `${use.bought} purchase line(s) in Finance`].filter(Boolean);
    if (why.length) throw new Error(`${it.name} cannot be deleted – it has ${why.join(', ')}. Set Active to No instead, so it is no longer offered.`);
    await sql.begin(async (tx) => {
      await tx`delete from stock_txn where item_id = ${id}`;
      await tx`delete from item where id = ${id}`;
    });
    return { to: '/inventory', msg: `${it.name} (${it.code}) has been deleted.` };
  });
}

/** The item edit form: Save, or Delete Item (button _del). */
export async function saveOrDelete(id: string, fd: FormData) {
  return fd.get('_del') ? deleteItem(id, fd) : saveItem(id, fd);
}
