'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { codeRule, takeCode } from '@/lib/structureCodes';
import { parseGstin, PAN_RE, PAN_TYPES, GST_STATES } from '@/lib/gst';

export async function saveCustomer(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_CUSTOMER_PRV', 'WRITE');
  await act(backOf(fd, '/finance/customers'), async () => {
    const o = formObj(fd);
    if (fd.get('_del') && id) {
      const [c] = await sql`select name from customer where id = ${id} and enterprise_id = ${u.enterpriseId}`;
      if (!c) throw new Error('Customer not found');
      const [n] = await sql`select (select count(*) from stock_txn where customer_id = ${id}) + (select count(*) from finance_txn where customer_id = ${id} or supplier_id = ${id})
        + (select count(*) from supplier_payment where supplier_id = ${id}) + (select count(*) from purchase_return where supplier_id = ${id}) n`;
      if (Number(n.n)) throw new Error(`${c.name} has sales or purchases recorded, so it cannot be deleted – set Active to No instead.`);
      await sql`delete from customer where id = ${id}`;
      return { to: '/finance/customers', msg: `Customer ${c.name} has been deleted.` };
    }
    const type = o.customer_type === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL';
    const isCust = o.is_customer === 'Y', isSup = o.is_supplier === 'Y';
    if (!isCust && !isSup) throw new Error('Tick whether this party is a customer, a supplier or both');
    const creditDays = isSup && o.credit_days ? Number(o.credit_days) : null;
    if (creditDays !== null && !(Number.isInteger(creditDays) && creditDays >= 0 && creditDays <= 365)) throw new Error('Credit days must be a whole number from 0 to 365');
    if (id && !isSup) {
      const [open] = await sql`select 1 from finance_txn where supplier_id = ${id} and payment_status = 'CREDIT' limit 1`;
      if (open) { const { supplierLedger } = await import('@/lib/payables'); if ((await supplierLedger(sql, id)).outstanding > 0) throw new Error('Money is still owed to this supplier – keep “a supplier” ticked until it is paid'); }
    }
    const name = o.name?.trim();
    if (!name) throw new Error(type === 'COMPANY' ? 'Registered name is required' : 'Name is required');
    if (type === 'INDIVIDUAL' && isCust && !o.phone) throw new Error('Phone is required for an individual customer');
    if (o.phone && !/^[0-9+\-\s]{7,15}$/.test(o.phone)) throw new Error('Enter a valid phone number');
    if (o.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) throw new Error('Enter a valid email');
    if (o.pincode && !/^[1-9][0-9]{5}$/.test(o.pincode)) throw new Error('PIN code is 6 digits');
    const reg = o.gst_registered === 'Y';
    let gstin: string | null = null, pan = o.pan ? o.pan.toUpperCase() : null, state = o.state_code ?? null, constitution: string | null = null;
    if (reg) {
      const g = parseGstin(o.gstin);
      if (!g.ok) throw new Error(`GSTIN: ${g.error}`);
      gstin = g.gstin; pan = g.pan; state = g.stateCode; constitution = g.constitution;
      const [dup] = await sql`select code, name from customer where enterprise_id = ${u.enterpriseId} and gstin = ${gstin} ${id ? sql`and id <> ${id}` : sql``}`;
      if (dup) throw new Error(`GSTIN ${gstin} is already customer ${dup.name} (${dup.code})`);
    } else if (pan) {
      if (!PAN_RE.test(pan)) throw new Error('PAN is 10 characters, e.g. ABCDE1234F');
      constitution = PAN_TYPES[pan[3]] ?? null;
    }
    if (!state || !GST_STATES[state]) throw new Error('Choose the state (place of supply)');
    if (o.phone) {
      const [dp] = await sql`select code, name from customer where enterprise_id = ${u.enterpriseId} and phone = ${o.phone} ${id ? sql`and id <> ${id}` : sql``}`;
      if (dp && type === 'INDIVIDUAL' && isCust) throw new Error(`Phone ${o.phone} is already customer ${dp.name} (${dp.code})`);
    }
    const v = { customer_type: type, name, trade_name: type === 'COMPANY' ? o.trade_name : null, contact_person: type === 'COMPANY' ? o.contact_person : null, phone: o.phone, email: o.email,
      gst_registered: reg ? 'Y' : 'N', gstin, pan, constitution, state_code: state, address: o.address, city: o.city, pincode: o.pincode, notes: o.notes,
      is_customer: isCust ? 'Y' : 'N', is_supplier: isSup ? 'Y' : 'N', credit_days: creditDays, payment_terms: isSup ? o.payment_terms : null, bank_details: isSup ? o.bank_details : null,
      active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date() };
    let code = o.code?.toUpperCase() ?? '';
    if (id) await sql`update customer set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql.begin(async (tx) => {
      if ((await codeRule(u.enterpriseId, 'customers'))?.method_code === 'AUTO') code = (await takeCode(tx, u.enterpriseId, 'customers'))!;
      if (!code) throw new Error('Customer code is required');
      await tx`insert into customer ${tx({ ...v, enterprise_id: u.enterpriseId, code, created_by: u.username })}`;
    });
    return { to: '/finance/customers', msg: `${isCust && isSup ? 'Customer & supplier' : isSup ? 'Supplier' : 'Customer'} ${name} has been ${id ? 'updated' : `created with code ${code}`}${reg ? ` (B2B · GSTIN ${gstin})` : ''}.` };
  });
}
