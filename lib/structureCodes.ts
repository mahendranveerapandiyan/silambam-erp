import 'server-only';
import { sql, type Tx } from './db';
import { getEntity } from './entities';

/** Structure records whose codes can be generated (Enterprise › Code Generation). */
export const CODE_ENTITIES = ['legal-employers', 'business-units', 'branches', 'classes', 'sections', 'jobs', 'student-grades', 'staff-grades', 'departments', 'positions', 'items', 'suppliers', 'customers'] as const;

/** Records outside the structure entities that also get generated codes. */
const EXTRA: Record<string, { table: string; label: string }> = { items: { table: 'item', label: 'Inventory Item' }, suppliers: { table: 'supplier', label: 'Supplier' }, customers: { table: 'customer', label: 'Customer' } };
export const codeTable = (key: string) => EXTRA[key]?.table ?? getEntity(key)!.table;
export const codeLabel = (key: string) => EXTRA[key]?.label ?? getEntity(key)!.label;

export type CodeRule = { entity_key: string; method_code: 'MANUAL' | 'AUTO'; prefix: string | null; separator: string | null; digits: number; start_no: number; next_no: number | null };

export async function codeRules(enterpriseId: string): Promise<Map<string, CodeRule>> {
  const rows = await sql`select * from structure_code_rule where enterprise_id = ${enterpriseId}`;
  return new Map(rows.map((r) => [r.entity_key as string, { ...(r as unknown as CodeRule), digits: Number(r.digits), start_no: Number(r.start_no), next_no: r.next_no === null ? null : Number(r.next_no) }]));
}
export async function codeRule(enterpriseId: string, key: string): Promise<CodeRule | null> {
  return (await codeRules(enterpriseId)).get(key) ?? null;
}

/** e.g. prefix BR, separator -, 3 digits, 7 → BR-007 (no prefix → 007). */
export function formatCode(r: Pick<CodeRule, 'prefix' | 'separator' | 'digits'>, n: number) {
  const num = String(n).padStart(r.digits, '0');
  return r.prefix ? `${r.prefix}${r.separator ?? ''}${num}` : num;
}

async function taken(tx: Tx | typeof sql, table: string, enterpriseId: string, code: string) {
  const [x] = await tx`select 1 from ${tx(table)} where enterprise_id = ${enterpriseId} and upper(code) = upper(${code})`;
  return !!x;
}

/** The code the next record will get (skips codes already in use); null when manual. */
export async function previewCode(enterpriseId: string, key: string) {
  const r = await codeRule(enterpriseId, key);
  if (!r || r.method_code !== 'AUTO') return null;
  const table = codeTable(key);
  let n = r.next_no ?? r.start_no;
  for (let i = 0; i < 10000 && (await taken(sql, table, enterpriseId, formatCode(r, n))); i++) n++;
  return formatCode(r, n);
}

/** Inside the create transaction: the next free code, and the counter moves on. Null when manual. */
export async function takeCode(tx: Tx, enterpriseId: string, key: string) {
  const [r] = await tx`select * from structure_code_rule where enterprise_id = ${enterpriseId} and entity_key = ${key} for update`;
  if (!r || r.method_code !== 'AUTO') return null;
  const rule = { prefix: r.prefix, separator: r.separator, digits: Number(r.digits) };
  const table = codeTable(key);
  let n = r.next_no === null ? Number(r.start_no) : Number(r.next_no);
  for (let i = 0; i < 10000 && (await taken(tx, table, enterpriseId, formatCode(rule, n))); i++) n++;
  await tx`update structure_code_rule set next_no = ${n + 1} where enterprise_id = ${enterpriseId} and entity_key = ${key}`;
  return formatCode(rule, n);
}
