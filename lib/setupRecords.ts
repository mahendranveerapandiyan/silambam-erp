import 'server-only';
import { sql, type Tx } from './db';
import type { SessionUser } from './auth';
import type { Entity } from './entities';
import { codeRule, takeCode } from './structureCodes';
import { dtChange } from './dt';
import { assertRefsEffective, usages } from './integrity';
import { formObj } from './util';
import { parseAttributes } from './fields';
import { fieldRules } from './fieldRules';
import { validateEntity } from './entityRules';

/*
 * Saving setup records (business units, branches, jobs, grades, departments, positions …):
 * shared by the setup pages and the Excel upload, so both follow the same checks.
 */

/** "CEO position", "Madurai East branch" – the record's name and type, for messages. */
export function title(e: Entity, name: string | null | undefined) {
  const type = e.label.toLowerCase();
  const n = (name ?? '').trim();
  if (!n) return `The ${type}`;
  return n.toLowerCase().endsWith(type) ? n : `${n} ${type}`;
}
export async function nameOf(e: Entity, id: string) {
  const [r] = await sql`select name from ${sql(e.table + '_f')} where id = ${id} order by effective_start_date desc limit 1`;
  return r?.name as string | undefined;
}
export const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** Fields marked lockOnUpdate keep the value they were created with. */
export async function keepLocked(tx: Tx, e: Entity, id: string, vals: Record<string, any>) {
  const locked = e.fields.filter((f) => f.lockOnUpdate);
  if (!locked.length) return;
  const [first] = await tx`select * from ${tx(e.table + '_f')} where id = ${id} order by effective_start_date limit 1`;
  for (const f of locked) vals[f.name] = first?.[f.name] ?? vals[f.name];
}

/** Field values from the form (multi-select lookups come as several values). */
export async function parse(e0: Entity, fd: FormData, enterpriseId: string) {
  const o = formObj(fd);
  // Configuration › Field Settings can make more fields mandatory
  const rules = await fieldRules(enterpriseId, `setup:${e0.key}`);
  const e: Entity = { ...e0, fields: e0.fields.map((f) => ({ ...f, required: f.required || rules[f.name] === 'Y' })) };
  const v: Record<string, any> = {};
  if (!o.name) throw new Error('Name is required');
  v.name = o.name;
  v.description = o.description ?? null;
  for (const f of e.fields) {
    if (f.showWhen && !f.showWhen.values.includes(o[f.showWhen.field] ?? '')) {
      v[f.name] = null; // not applicable for the chosen option
      continue;
    }
    if (f.type === 'multilookup') {
      const codes = fd.getAll(f.name).map(String).filter(Boolean);
      if (f.required && !codes.length) throw new Error(`${f.label} is required`);
      v[f.name] = codes.length ? codes.join(',') : null;
      continue;
    }
    const raw = o[f.name] ?? null;
    if (f.required && !raw) throw new Error(`${f.label} is required`);
    v[f.name] = f.type === 'number' ? (raw === null ? null : Number(raw)) : f.type === 'yesno' ? (raw === 'N' ? 'N' : 'Y') : raw;
    if (f.type === 'number' && raw !== null && Number.isNaN(v[f.name])) throw new Error(`${f.label} must be a number`);
  }
  v.attributes = await parseAttributes(enterpriseId, `setup:${e.key}`, fd);
  return { ...v, ...(e.fixed ?? {}) };
}


/** Create a record (code typed, or taken from Code Generation when automatic). */
export async function createRecord(tx: Tx, u: SessionUser, e: Entity, fd: FormData, start: string) {
  const o = formObj(fd);
  const auto = (await codeRule(u.enterpriseId, e.key))?.method_code === 'AUTO';
  if (!auto && !o.code) throw new Error('Code is required');
  if (!start) throw new Error('Effective start date is required');
  const vals = await parse(e, fd, u.enterpriseId);
  await assertRefsEffective(tx, e.key, vals, start);
  await validateEntity(tx, e.key, vals, { id: null, date: start });
  const code = auto ? await takeCode(tx, u.enterpriseId, e.key) : o.code!.toUpperCase();
  const [dup] = await tx`select 1 from ${tx(e.table)} where enterprise_id = ${u.enterpriseId} and upper(code) = upper(${code})`;
  if (dup) throw new Error(`The code ${code} is already used by another ${e.label.toLowerCase()}`);
  const [b] = await tx`insert into ${tx(e.table)} (enterprise_id, code, created_by) values (${u.enterpriseId}, ${code}, ${u.username}) returning id`;
  await tx`insert into ${tx(e.table + '_f')} ${tx({ id: b.id, effective_start_date: start, ...vals, created_by: u.username, last_updated_by: u.username })}`;
  return { id: String(b.id), code: code as string, vals };
}

/** Update (new version from a date) or correct the version current on that date. */
export async function updateRecord(tx: Tx, u: SessionUser, e: Entity, id: string, fd: FormData, date: string, mode: 'UPDATE' | 'CORRECT') {
  if (!date) throw new Error('Effective date is required');
  const vals = await parse(e, fd, u.enterpriseId);
  let checkDate = date;
  if (mode === 'CORRECT') {
    const [cur] = await tx`select effective_start_date from ${tx(e.table + '_f')} where id = ${id} and ${date}::date between effective_start_date and effective_end_date`;
    if (cur) checkDate = cur.effective_start_date;
  }
  await keepLocked(tx, e, id, vals);
  await assertRefsEffective(tx, e.key, vals, checkDate);
  await validateEntity(tx, e.key, vals, { id, date: checkDate });
  await dtChange(tx, e.table, id, date, mode, vals, u.username);
  return { vals };
}

/** Delete a record completely – only when nothing uses it. */
export async function deleteRecord(tx: Tx, u: SessionUser, e: Entity, id: string) {
  const used = await usages(tx, e.table, id);
  if (used.length) throw new Error(`Cannot delete: used by ${used.map((x) => `${x.label} (${x.count})`).join(', ')}. End-date it instead.`);
  await tx`delete from ${tx(e.table)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
}
