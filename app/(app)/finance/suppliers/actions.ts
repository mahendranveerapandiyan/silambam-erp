'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { codeRule, takeCode } from '@/lib/structureCodes';

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export async function saveSupplier(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_SUPPLIER_PRV', 'WRITE');
  await act(backOf(fd, '/finance/suppliers'), async () => {
    const o = formObj(fd);
    if (fd.get('_del') && id) return deleteSupplier(u.enterpriseId, id);
    const name = o.name?.trim();
    if (!name) throw new Error('Supplier name is required');
    const gstin = o.gstin ? o.gstin.toUpperCase().replace(/\s/g, '') : null;
    if (gstin && !GSTIN.test(gstin)) throw new Error('GSTIN should be 15 characters, e.g. 33ABCDE1234F1Z5');
    if (o.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) throw new Error('Enter a valid email');
    if (o.phone && !/^[0-9+\-\s]{7,15}$/.test(o.phone)) throw new Error('Enter a valid phone number');
    const [dup] = await sql`select code from supplier where enterprise_id = ${u.enterpriseId} and lower(name) = lower(${name}) ${id ? sql`and id <> ${id}` : sql``}`;
    if (dup) throw new Error(`A supplier named ${name} already exists (${dup.code})`);
    const creditDays = o.credit_days ? Number(o.credit_days) : null;
    if (creditDays !== null && !(Number.isInteger(creditDays) && creditDays >= 0 && creditDays <= 365)) throw new Error('Credit days must be a whole number from 0 to 365');
    const v = { name, credit_days: creditDays, contact_person: o.contact_person, phone: o.phone, email: o.email, gstin, address: o.address, city: o.city, payment_terms: o.payment_terms,
      bank_details: o.bank_details, notes: o.notes, active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date() };
    let code = o.code?.toUpperCase() ?? '';
    if (id) await sql`update supplier set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql.begin(async (tx) => {
      const auto = (await codeRule(u.enterpriseId, 'suppliers'))?.method_code === 'AUTO';
      if (auto) code = (await takeCode(tx, u.enterpriseId, 'suppliers'))!;
      if (!code) throw new Error('Supplier code is required (Enterprise › Code Generation sets supplier codes to Manual)');
      const [c] = await tx`select 1 from supplier where enterprise_id = ${u.enterpriseId} and upper(code) = ${code}`;
      if (c) throw new Error(`Supplier code ${code} is already used`);
      await tx`insert into supplier ${tx({ ...v, enterprise_id: u.enterpriseId, code, created_by: u.username })}`;
    });
    return { to: '/finance/suppliers', msg: `Supplier ${name} has been ${id ? 'updated' : `created with code ${code}`}.` };
  });
}

async function deleteSupplier(enterpriseId: string, id: string) {
  const [s] = await sql`select name from supplier where id = ${id} and enterprise_id = ${enterpriseId}`;
  if (!s) throw new Error('Supplier not found');
  const [n] = await sql`select count(*)::int n from finance_txn where supplier_id = ${id}`;
  if (n.n) throw new Error(`${s.name} has ${n.n} purchase(s) recorded, so it cannot be deleted – set Active to No instead.`);
  await sql`delete from supplier where id = ${id}`;
  return { to: '/finance/suppliers', msg: `Supplier ${s.name} has been deleted.` };
}
