'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { codeRule, takeCode } from '@/lib/structureCodes';
import { parseGstin, PAN_RE, PAN_TYPES, GST_STATES } from '@/lib/gst';
import { readBill } from '@/lib/attachments';
import { parseAttributes } from '@/lib/fields';
import { enforceRequired } from '@/lib/fieldRules';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^[0-9+\-\s()]{7,18}$/;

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
      return { to: '/finance/customers', msg: `${c.name} has been deleted.` };
    }
    await enforceRequired(u.enterpriseId, 'CUSTOMER', fd);
    const [prev] = id ? await sql`select attributes from customer where id = ${id} and enterprise_id = ${u.enterpriseId}` : [];
    const attributes = await parseAttributes(u.enterpriseId, 'CUSTOMER', fd, prev?.attributes ?? {});
    // ---- basic details
    const type = o.customer_type === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'COMPANY';
    const isCust = o.is_customer === 'Y', isSup = o.is_supplier === 'Y';
    if (!isCust && !isSup) throw new Error('Tick whether this party is a customer, a supplier or both');
    const name = o.name?.trim();
    if (!name) throw new Error('Display name is required');
    if (o.email && !EMAIL.test(o.email)) throw new Error('Enter a valid email address');
    if (o.phone && !PHONE.test(o.phone)) throw new Error('Enter a valid phone number');
    // ---- tax details
    const treat = ['REGISTERED', 'UNREGISTERED', 'OVERSEAS'].includes(o.gst_treatment ?? '') ? o.gst_treatment! : '';
    if (!treat) throw new Error('Choose the GST treatment');
    let gstin: string | null = null, pan = o.pan ? o.pan.toUpperCase() : null, state = o.state_code ?? null, constitution: string | null = null;
    if (treat === 'REGISTERED') {
      const g = parseGstin(o.gstin);
      if (!g.ok) throw new Error(`GSTIN: ${g.error}`);
      gstin = g.gstin; pan = g.pan; state = g.stateCode; constitution = g.constitution;
      const [dup] = await sql`select code, name from customer where enterprise_id = ${u.enterpriseId} and gstin = ${gstin} ${id ? sql`and id <> ${id}` : sql``}`;
      if (dup) throw new Error(`GSTIN ${gstin} is already ${dup.name} (${dup.code})`);
    } else if (treat === 'OVERSEAS') state = '96';
    if (pan && treat !== 'REGISTERED') {
      if (!PAN_RE.test(pan)) throw new Error('PAN is 10 characters, e.g. ABCDE1234F');
      constitution = PAN_TYPES[pan[3]] ?? null;
    }
    if (!state || !GST_STATES[state]) throw new Error('Choose the place of supply');
    if (!['TAXABLE', 'EXEMPT'].includes(o.tax_preference ?? '')) throw new Error('Choose the tax preference');
    const terms = ['DUE_ON_RECEIPT', 'END_OF_MONTH', 'END_OF_NEXT_MONTH', 'NET'].includes(o.payment_terms_code ?? '') ? o.payment_terms_code! : 'DUE_ON_RECEIPT';
    const days = terms === 'NET' ? Number(o.credit_days) : null;
    if (terms === 'NET' && !(Number.isInteger(days) && days! >= 1 && days! <= 365)) throw new Error('Net days must be a whole number from 1 to 365');
    // ---- addresses
    for (const p of ['billing', 'shipping']) {
      const pin = o[`${p}_pincode`], ph = o[`${p}_phone`];
      if (pin && o[`${p}_country`] === 'IN' && !/^[1-9][0-9]{5}$/.test(pin)) throw new Error(`${p === 'billing' ? 'Billing' : 'Shipping'} PIN code is 6 digits`);
      if (ph && !PHONE.test(ph)) throw new Error(`${p === 'billing' ? 'Billing' : 'Shipping'} phone is not valid`);
    }
    // ---- contact persons
    const g = (k: string) => fd.getAll(k).map((v) => String(v).trim());
    const [ti, fi, la, em, wo, mo] = [g('c_title'), g('c_first'), g('c_last'), g('c_email'), g('c_work'), g('c_mobile')];
    const contacts = fi.map((first, i) => ({ title_code: ti[i] || null, first_name: first, last_name: la[i] || null, email: em[i] || null, work_phone: wo[i] || null, mobile: mo[i] || null, seq: i + 1 }))
      .filter((c) => c.first_name || c.last_name || c.email || c.work_phone || c.mobile);
    for (const c of contacts) {
      if (!c.first_name) throw new Error('Every contact person needs a first name');
      if (c.email && !EMAIL.test(c.email)) throw new Error(`${c.first_name}: enter a valid email`);
      if ((c.work_phone && !PHONE.test(c.work_phone)) || (c.mobile && !PHONE.test(c.mobile))) throw new Error(`${c.first_name}: enter a valid phone number`);
    }
    // ---- documents
    const docs: NonNullable<Awaited<ReturnType<typeof readBill>>>[] = [];
    for (const f of fd.getAll('docs')) { const d = await readBill(f); if (d) docs.push(d); }
    const delDocs = fd.getAll('del_doc').map(String).filter(Boolean);
    if (id && !isSup) {
      const { supplierLedger } = await import('@/lib/payables');
      if ((await supplierLedger(sql, id)).outstanding > 0) throw new Error('Money is still owed to this supplier – keep “a supplier” ticked until it is paid');
    }
    const v = {
      attributes: attributes as any,
      customer_type: type, name, company_name: type === 'COMPANY' ? o.company_name ?? null : null, trade_name: null, currency_code: o.currency_code ?? 'INR', language_code: o.language_code ?? 'EN',
      email: o.email ?? null, phone: o.phone ?? null, gst_treatment: treat, gst_registered: treat === 'REGISTERED' ? 'Y' : 'N', gstin, pan, constitution, state_code: state,
      tax_preference: o.tax_preference, gst_tds_flag: o.gst_tds_flag === 'Y' ? 'Y' : 'N', payment_terms_code: terms, credit_days: days, payment_terms: null,
      bank_details: isSup ? o.bank_details ?? null : null, is_customer: isCust ? 'Y' : 'N', is_supplier: isSup ? 'Y' : 'N',
      billing_attention: o.billing_attention ?? null, address: o.billing_address ?? null, billing_address2: o.billing_address2 ?? null, city: o.billing_city ?? null,
      billing_state: o.billing_state ?? null, pincode: o.billing_pincode ?? null, billing_country: o.billing_country ?? null, billing_phone: o.billing_phone ?? null,
      shipping_attention: o.shipping_attention ?? null, shipping_address: o.shipping_address ?? null, shipping_address2: o.shipping_address2 ?? null, shipping_city: o.shipping_city ?? null,
      shipping_state: o.shipping_state ?? null, shipping_pincode: o.shipping_pincode ?? null, shipping_country: o.shipping_country ?? null, shipping_phone: o.shipping_phone ?? null,
      contact_person: contacts[0] ? [contacts[0].first_name, contacts[0].last_name].filter(Boolean).join(' ') : null,
      notes: o.notes ?? null, active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date(),
    };
    let code = o.code?.toUpperCase() ?? '';
    await sql.begin(async (tx) => {
      let cid = id;
      if (id) await tx`update customer set ${tx(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
      else {
        if ((await codeRule(u.enterpriseId, 'customers'))?.method_code === 'AUTO') code = (await takeCode(tx, u.enterpriseId, 'customers'))!;
        if (!code) throw new Error('Customer code is required');
        cid = String((await tx`insert into customer ${tx({ ...v, enterprise_id: u.enterpriseId, code, created_by: u.username })} returning id`)[0].id);
      }
      await tx`delete from customer_contact where customer_id = ${cid}`;
      for (const c of contacts) await tx`insert into customer_contact ${tx({ ...c, customer_id: cid })}`;
      if (delDocs.length) await tx`delete from customer_document where customer_id = ${cid} and id in ${tx(delDocs)}`;
      for (const d of docs) await tx`insert into customer_document (customer_id, file_name, mime, data, created_by) values (${cid}, ${d.name ?? null}, ${d.mime}, ${d.data}, ${u.username})`;
    });
    const role = isCust && isSup ? 'Customer & supplier' : isSup ? 'Supplier' : 'Customer';
    return { to: '/finance/customers', msg: `${role} ${name} has been ${id ? 'updated' : `created with code ${code}`}${gstin ? ` (GSTIN ${gstin})` : ''}.` };
  });
}
