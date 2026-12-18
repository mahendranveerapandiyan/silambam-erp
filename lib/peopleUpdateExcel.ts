import 'server-only';
import ExcelJS from 'exceljs';
import { sql } from './db';
import type { SessionUser } from './auth';
import { can } from './auth';
import { ENTITIES } from './entities';
import { COLUMNS, templateColumns, toISODate, refId, type Col, type Checked, type Result } from './bulkPeople';
import { applyAssignmentAction } from './assignmentActions';
import { assertStudentEdit } from './controls';
import { activeFields } from './fields';
import { dtChange } from './dt';
import { studentChanged } from './notifications';
import { studentScopeSql } from './scope';
import { actionByType, type PersonKind } from './people';
import { todayISO } from './util';

/*
 * Correct / update existing students or staff from Excel:
 *   1. download the current data (all, or the people ticked in the directory)
 *   2. change the cells, and on each changed row choose the Change Type:
 *        Correct – fix the version effective on the Effective Date (no history kept)
 *        Update  – a new version from the Effective Date (history kept); with an Action
 *                  (Grade Promotion, Transfer, Re-admission …) it is a new assignment record
 *   3. upload: each row is compared with the record and fully checked (nothing saved), then import.
 * Empty cell = keep as is; a single "-" clears a value. Only the cells that differ are changed.
 */

type UCol = Col & { group: 'KEY' | 'CHANGE' | 'PERSON' | 'DOB' | 'ASG' | 'CONTACT' | 'AF'; af?: { code: string; type: string; lookup?: string | null } };

const CHANGE: Col[] = [
  { key: 'change', header: 'Change Type', type: 'text', note: 'Correct (fix the record, no history) or Update (a new version from the Effective Date). Empty = the row is not changed.' },
  { key: 'effective_date', header: 'Effective Date', type: 'date', note: 'Update: the date the change starts. Correct: the date of the version to fix. Empty = today.' },
  { key: 'action', header: 'Action', type: 'text', note: 'An assignment action, e.g. Grade Promotion, Transfer, Re-admission, Withdrawal. Empty = Change Details (Update) or the action of the version (Correct).' },
];

const ASG_KEYS: Record<PersonKind, string[]> = {
  STUDENT: ['branch_id', 'class_id', 'section_id', 'academic_year_id', 'student_grade_id', 'house_id', 'fee_frequency_code', 'fee_amount'],
  STAFF: ['legal_employer_id', 'business_unit_id', 'branch_id', 'location_id', 'department_id', 'job_id', 'position_id', 'staff_grade_id', 'employment_type_code', 'employment_category_code', 'payroll_status_code', 'manager_person_id'],
};
const RELS = ['FATHER', 'MOTHER', 'GUARDIAN'];
const CONTACT_PARTS = ['name', 'phone', 'email', 'occupation'];

/** The columns of the update sheet: number, change type, person, assignment, parents (students), additional fields. */
export async function updateColumns(enterpriseId: string, kind: PersonKind): Promise<UCol[]> {
  const visible = new Set((await templateColumns(enterpriseId, kind)).map((c) => c.key));
  const all = COLUMNS[kind];
  const pick = (k: string) => all.find((c) => c.key === k);
  const cols: UCol[] = [
    { key: 'number', header: kind === 'STUDENT' ? 'Student No.' : 'Staff No.', type: 'text', required: true, group: 'KEY', note: 'identifies the record – do not change it' },
    ...CHANGE.map((c) => ({ ...c, group: 'CHANGE' as const })),
  ];
  for (const c of all.filter((x) => x.page === kind && visible.has(x.key))) cols.push({ ...c, required: false, group: c.key === 'date_of_birth' ? 'DOB' : 'PERSON' });
  for (const k of ASG_KEYS[kind]) {
    const c = k === 'house_id' ? ({ key: 'house_id', header: 'House', type: 'ref', ref: 'houses', page: 'STUDENT_ASSIGNMENT' } as Col) : pick(k);
    if (c && (visible.has(k) || k === 'house_id' || k === 'branch_id')) cols.push({ ...c, required: false, note: undefined, group: 'ASG' });
  }
  if (kind === 'STUDENT') for (const c of all.filter((x) => x.page === 'STUDENT_PARENTS' && visible.has(x.key))) cols.push({ ...c, required: false, group: 'CONTACT' });
  for (const f of await activeFields(enterpriseId, kind)) {
    cols.push({ key: `af_${f.field_code}`, header: f.label, type: f.data_type === 'LOOKUP' ? 'lookup' : f.data_type === 'DATE' ? 'date' : f.data_type === 'NUMBER' ? 'number' : f.data_type === 'YESNO' ? 'yesno' : 'text',
      lookup: f.lookup_type ?? undefined, note: 'additional field', group: 'AF', af: { code: f.field_code, type: f.data_type, lookup: f.lookup_type } });
  }
  return cols;
}

// ------------------------------------------------------------------ current data
/** id → the label used in the sheet: the name, or the code when two records (under the same parent) share the name. */
async function refLabels(enterpriseId: string, entityKey: string, date: string) {
  const e = ENTITIES[entityKey];
  const pf = e.parentRef?.field;
  const rows = await sql`select b.id, b.code, f.name, f.parent from ${sql(e.table)} b
    join lateral (select name, ${pf ? sql`${sql(pf)}::text` : sql`null::text`} parent from ${sql(e.table + '_f')} x where x.id = b.id
      order by (${date}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) f on true
    where b.enterprise_id = ${enterpriseId}`;
  const key = (r: any) => `${r.parent ?? ''}|${String(r.name).toLowerCase()}`;
  const count = new Map<string, number>();
  for (const r of rows) count.set(key(r), (count.get(key(r)) ?? 0) + 1);
  return new Map(rows.map((r) => [String(r.id), count.get(key(r))! > 1 ? String(r.code) : String(r.name)]));
}

type Cur = { person_id: string; number: string; name: string; pf: Record<string, any>; dob: string | null; af: Record<string, any>; contacts: Record<string, Record<string, any>> };

async function currentRecords(u: SessionUser, kind: PersonKind, date: string, ids: string[] | null, numbers: string[] | null): Promise<Cur[]> {
  const rows = await sql`select a.person_id, a.assignment_number, p.date_of_birth, pf.*, af.*, af.attributes asg_attributes, pf.attributes person_attributes
    from assignment a
    join person p on p.id = a.person_id
    left join lateral (select * from person_f x where x.id = p.id order by (${date}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) pf on true
    left join lateral (select * from assignment_f x where x.id = a.id order by (${date}::date between x.effective_start_date and x.effective_end_date) desc, x.effective_start_date desc limit 1) af on true
    left join assignment_status_f st on st.id = af.assignment_status_id and ${date}::date between st.effective_start_date and st.effective_end_date
    where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = ${kind}
      ${ids ? sql`and a.person_id in ${sql(ids.length ? ids : ['0'])}` : numbers ? sql`and upper(a.assignment_number) in ${sql(numbers.length ? numbers : [''])}` : sql`and st.system_status_code = 'ACTIVE'`}
      ${kind === 'STUDENT' ? studentScopeSql(u, date) : sql``}
    order by pf.first_name, pf.last_name`;
  const pids = rows.map((r) => String(r.person_id));
  const contacts = kind === 'STUDENT' && pids.length ? await sql`select * from person_contact where person_id in ${sql(pids)} order by id` : [];
  return rows.map((r) => {
    const c: Record<string, Record<string, any>> = {};
    for (const x of contacts.filter((x) => String(x.person_id) === String(r.person_id))) c[x.relationship_code] ??= x;
    return { person_id: String(r.person_id), number: r.assignment_number, name: [r.first_name, r.last_name].filter(Boolean).join(' '), pf: r, dob: r.date_of_birth, af: r.person_attributes ?? {}, contacts: c };
  });
}

const colLetter = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** The sheet filled with the current records (all active ones, or the ticked people). */
export async function buildUpdateWorkbook(u: SessionUser, kind: PersonKind, ids: string[] | null) {
  const E = u.enterpriseId;
  const date = todayISO();
  const cols = await updateColumns(E, kind);
  const recs = await currentRecords(u, kind, date, ids, null);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind === 'STUDENT' ? 'Students' : 'Staff', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
  const lists = wb.addWorksheet('Lists');
  const readme = wb.addWorksheet('Read me');
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  const color: Record<UCol['group'], string> = { KEY: 'FF0369A1', CHANGE: 'FFB45309', PERSON: 'FF334155', DOB: 'FF334155', ASG: 'FF15803D', CONTACT: 'FF7C3AED', AF: 'FF475569' };
  ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color[cols[i - 1].group] } }; });

  // lists and the values shown for codes / ids
  const meanings = new Map<string, string>();
  for (const t of [...new Set(cols.filter((c) => c.lookup).map((c) => c.lookup!))])
    for (const r of await sql`select lookup_code, meaning from lookup_value where lookup_type = ${t}`) meanings.set(`${t}|${r.lookup_code}`, r.meaning);
  const refs: Record<string, Map<string, string>> = {};
  for (const c of cols.filter((x) => x.type === 'ref')) refs[c.key] = await refLabels(E, c.ref!, date);
  const years = new Map((await sql`select id, name from academic_year where enterprise_id = ${E} order by start_date desc`).map((y) => [String(y.id), String(y.name)]));
  const managers = new Map((await sql`select person_id, assignment_number from assignment where enterprise_id = ${E} and assignment_type = 'STAFF'`).map((m) => [String(m.person_id), String(m.assignment_number)]));
  const actions = (await sql`select distinct f.name from action a join action_f f on f.id = a.id and ${date}::date between f.effective_start_date and f.effective_end_date
    where a.enterprise_id = ${E} and f.person_category = ${kind} and f.active_flag = 'Y' order by f.name`).map((r) => String(r.name));

  let li = 0;
  for (const [i, c] of cols.entries()) {
    if (c.type === 'date') ws.getColumn(i + 1).numFmt = 'dd-mmm-yyyy';
    if (/phone|mobile|postal|number|^number$/i.test(c.key + c.header) && c.type === 'text') ws.getColumn(i + 1).numFmt = '@';
    let vals: string[] = [];
    if (c.key === 'change') vals = ['Correct', 'Update'];
    else if (c.key === 'action') vals = actions;
    else if (c.type === 'lookup' && c.lookup) vals = (await sql`select meaning from lookup_value where lookup_type = ${c.lookup} and enabled_flag = 'Y' order by display_seq, meaning`).map((r) => r.meaning as string);
    else if (c.type === 'ref') vals = [...new Set(refs[c.key].values())].sort();
    else if (c.type === 'year') vals = [...years.values()];
    else if (c.type === 'yesno') vals = ['Y', 'N'];
    if (!vals.length) continue;
    const L = colLetter(li++);
    lists.getCell(`${L}1`).value = c.header; lists.getCell(`${L}1`).font = { bold: true };
    vals.forEach((v, k) => { lists.getCell(`${L}${k + 2}`).value = v; });
    lists.getColumn(L).width = Math.max(16, c.header.length + 4);
    for (let r = 2; r <= Math.max(recs.length + 50, 200); r++) ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$${L}$2:$${L}$${vals.length + 1}`], showErrorMessage: false };
  }

  for (const [ri, r] of recs.entries()) {
    const row: Record<string, unknown> = { number: r.number };
    for (const c of cols) {
      let v: any;
      if (c.group === 'PERSON' || c.group === 'ASG') v = r.pf[c.key];
      else if (c.group === 'DOB') v = r.dob;
      else if (c.group === 'CONTACT') { const [rel, part] = c.key.split('_'); v = r.contacts[rel.toUpperCase()]?.[part]; }
      else if (c.group === 'AF') v = r.af[c.af!.code];
      else continue;
      if (v === null || v === undefined || v === '') continue;
      if (c.type === 'lookup') v = meanings.get(`${c.lookup}|${v}`) ?? v;
      else if (c.type === 'ref') v = refs[c.key].get(String(v)) ?? String(v);
      else if (c.type === 'year') v = years.get(String(v)) ?? String(v);
      else if (c.type === 'staffno') v = managers.get(String(v)) ?? '';
      else if (c.type === 'date') v = new Date(`${String(v).slice(0, 10)}T00:00:00Z`);
      else if (c.type === 'number') v = Number(v);
      row[c.key] = v;
    }
    // rows are placed by index: the drop-down lists already reach further down the sheet
    const xr = ws.getRow(ri + 2);
    cols.forEach((c, i) => { if (row[c.key] !== undefined) xr.getCell(i + 1).value = row[c.key] as ExcelJS.CellValue; });
  }

  readme.columns = [{ header: 'Column', key: 'h', width: 28 }, { header: 'What to enter', key: 'n', width: 100 }];
  readme.getRow(1).font = { bold: true };
  for (const line of [
    'Change the cells you want to fix, then choose the Change Type on that row. Rows with no Change Type are left as they are.',
    'Correct: fixes the record as it is on the Effective Date – no history is kept (use it for typing mistakes).',
    'Update: a new version from the Effective Date – the old values stay in the history (use it for real changes: new mobile number, class change …).',
    'New assignment: Update with an Action – e.g. Grade Promotion with the new grade, Transfer with the new branch / class, Re-admission for a withdrawn student (Rehire for staff), Withdrawal / Termination.',
    'An empty cell keeps the current value; a single - (dash) clears it. Only cells that differ from the record are changed.',
    'Upload: every row is compared and checked first (nothing is saved); then import the rows that passed. Up to 1,000 rows.',
    'Colours of the column names: blue = identifies the record, orange = what to do, grey = personal details, green = assignment, purple = parents.',
  ]) readme.addRow({ h: 'How it works', n: line });
  readme.addRow({});
  for (const c of cols) readme.addRow({ h: c.header, n: c.note ?? (c.type === 'ref' ? 'the name (or the code when two share a name) – see the Lists sheet' : c.type === 'lookup' ? 'a value from the list' : c.type === 'date' ? 'a date, e.g. 15-04-2012' : c.type === 'staffno' ? 'the staff number of the manager' : '') });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ------------------------------------------------------------------ upload
const norm = (s: unknown) => String(s ?? '').replace(/\*/g, '').trim().toLowerCase();
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as any;
    if ('result' in o) return cellText(o.result);
    if ('text' in o) return String(o.text);
    if ('richText' in o) return o.richText.map((x: any) => x.text).join('');
  }
  return String(v).trim();
}

export type URow = { row: number; values: Record<string, string> };

export async function readUpdateUpload(enterpriseId: string, kind: PersonKind, data: Buffer): Promise<URow[]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('The file could not be read – upload the Excel (.xlsx) file you downloaded here.'); }
  const ws = wb.worksheets.find((w) => !['lists', 'read me'].includes(w.name.toLowerCase()));
  if (!ws) throw new Error('The workbook has no sheet with data.');
  const cols = await updateColumns(enterpriseId, kind);
  const byHeader = new Map<string, string>();
  for (const c of cols) { byHeader.set(norm(c.header), c.key); byHeader.set(norm(c.key), c.key); }
  const head: (string | null)[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { head[i] = byHeader.get(norm(cellText(cell.value))) ?? null; });
  if (!head.includes('number') || !head.includes('change')) throw new Error(`The first row must hold the column names of the download (${kind === 'STUDENT' ? 'Student No.' : 'Staff No.'}, Change Type, …). Download the current data and change it.`);
  const rows: URow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values: Record<string, string> = {};
    r.eachCell({ includeEmpty: false }, (cell, i) => { const k = head[i]; if (k) values[k] = cellText(cell.value); });
    if (Object.values(values).some((v) => v)) rows.push({ row: n, values });
  });
  if (!rows.length) throw new Error('The sheet has no rows.');
  if (rows.length > 1000) throw new Error(`The sheet has ${rows.length} rows – upload at most 1,000 at a time.`);
  return rows;
}

const CLEAR = '-';
const same = (a: unknown, b: unknown) => {
  const x = a === null || a === undefined ? '' : String(a), y = b === null || b === undefined ? '' : String(b);
  if (x === y) return true;
  if (x !== '' && y !== '' && !Number.isNaN(Number(x)) && !Number.isNaN(Number(y)) && /^[\d.\s-]+$/.test(x + y)) return Number(x) === Number(y);
  return x.slice(0, 10) === y.slice(0, 10) && /^\d{4}-\d{2}-\d{2}/.test(x) && /^\d{4}-\d{2}-\d{2}/.test(y);
};

/** A cell as the stored value (code / id / ISO date); errors are added to the list. */
async function resolve(u: SessionUser, c: UCol, raw: string, date: string, errors: string[], parentId?: string | null): Promise<string | null> {
  if (raw === CLEAR) return null;
  switch (c.type) {
    case 'date': { const d = toISODate(raw); if (!d) errors.push(`${c.header} "${raw}" is not a date`); return d; }
    case 'number': if (Number.isNaN(Number(raw))) errors.push(`${c.header} "${raw}" is not a number`); return raw;
    case 'yesno': { const v = /^(y|yes|true|1)$/i.test(raw) ? 'Y' : /^(n|no|false|0)$/i.test(raw) ? 'N' : null; if (!v) errors.push(`${c.header}: use Y or N`); return v; }
    case 'lookup': {
      const [l] = await sql`select lookup_code from lookup_value where lookup_type = ${c.lookup!} and enabled_flag = 'Y' and (upper(lookup_code) = upper(${raw}) or upper(meaning) = upper(${raw})) limit 1`;
      if (!l) errors.push(`${c.header} "${raw}" is not in the list`);
      return l ? String(l.lookup_code) : null;
    }
    case 'ref': {
      const pf = ENTITIES[c.ref!].parentRef?.field;
      let id = parentId && pf ? await refId(u.enterpriseId, c.ref!, raw, date, { field: pf, id: parentId }) : null;
      if (!id) id = await refId(u.enterpriseId, c.ref!, raw, date);
      if (!id) errors.push(`${c.header} "${raw}" was not found on ${date}`);
      if (id === 'MANY') errors.push(`${c.header} "${raw}" matches more than one – use the code`);
      return id && id !== 'MANY' ? id : null;
    }
    case 'year': {
      const [y] = await sql`select id from academic_year where enterprise_id = ${u.enterpriseId} and (upper(name) = upper(${raw}) or upper(code) = upper(${raw}))`;
      if (!y) errors.push(`Academic Year "${raw}" was not found`);
      return y ? String(y.id) : null;
    }
    case 'staffno': {
      const [m] = await sql`select person_id from assignment where enterprise_id = ${u.enterpriseId} and assignment_type = 'STAFF' and upper(assignment_number) = upper(${raw})`;
      if (!m) errors.push(`Manager staff number "${raw}" was not found`);
      return m ? String(m.person_id) : null;
    }
    default: return raw;
  }
}

class DryRun extends Error {}

/** Compare every row with the record and check (dryRun) or save the changes. */
export async function runUpdateRows(u: SessionUser, kind: PersonKind, rows: URow[], dryRun: boolean): Promise<{ checked: Checked[]; results: Result[] }> {
  const cols = await updateColumns(u.enterpriseId, kind);
  const today = todayISO();
  const actionPriv = can(u, kind === 'STUDENT' ? 'CD_STUDENT_ACTION_PRV' : 'CD_STAFF_ACTION_PRV', 'WRITE');
  const personPriv = can(u, kind === 'STUDENT' ? 'CD_STUDENT_DIRECTORY_PRV' : 'CD_STAFF_DIRECTORY_PRV', 'WRITE');
  const checked: Checked[] = [], results: Result[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    const v = r.values;
    const errors: string[] = [];
    const number = (v.number ?? '').trim();
    let name = [v.first_name, v.last_name].filter(Boolean).join(' ') || number || '(no number)';
    let personId: string | undefined;
    let message = '';
    try {
      if (!number) throw new Error(`${kind === 'STUDENT' ? 'Student' : 'Staff'} No. is required`);
      if (seen.has(number.toUpperCase())) throw new Error(`The same number is on row ${seen.get(number.toUpperCase())}`);
      seen.set(number.toUpperCase(), r.row);
      const changeRaw = norm(v.change);
      const mode = changeRaw.startsWith('c') ? 'CORRECT' : changeRaw.startsWith('u') ? 'UPDATE' : changeRaw ? 'BAD' : '';
      if (mode === 'BAD') throw new Error(`Change Type "${v.change}" – use Correct or Update`);
      const date = v.effective_date ? toISODate(v.effective_date) : today;
      if (!date) throw new Error(`Effective Date "${v.effective_date}" is not a date`);
      const [cur] = await currentRecords(u, kind, date, null, [number.toUpperCase()]);
      if (!cur) throw new Error(`No ${kind === 'STUDENT' ? 'student' : 'staff member'} with the number ${number} that you may change`);
      personId = cur.person_id; name = cur.name;
      const [pv] = await sql`select * from person_f where id = ${cur.person_id} and ${date}::date between effective_start_date and effective_end_date`;
      const [av] = await sql`select af.* from assignment a join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
        where a.person_id = ${cur.person_id} and a.assignment_type = ${kind}`;

      // what differs from the record
      const person: Record<string, any> = {}, asg: Record<string, string | null> = {}, contacts: Record<string, Record<string, string | null>> = {}, attrs: Record<string, any> = {};
      let dob: string | null | undefined;
      for (const c of cols.filter((x) => x.group === 'PERSON' || x.group === 'DOB' || x.group === 'CONTACT' || x.group === 'AF')) {
        const raw = (v[c.key] ?? '').trim();
        if (!raw) continue;
        const val = await resolve(u, c, raw, date, errors);
        if (c.group === 'PERSON') { if (!same(val, pv?.[c.key])) person[c.key] = val; }
        else if (c.group === 'DOB') { if (!same(val, cur.dob)) dob = val; }
        else if (c.group === 'AF') { if (!same(val, cur.af[c.af!.code])) attrs[c.af!.code] = c.af!.type === 'NUMBER' && val !== null ? Number(val) : val; }
        else { const [rel, part] = c.key.split('_'); if (!same(val, cur.contacts[rel.toUpperCase()]?.[part])) (contacts[rel.toUpperCase()] ??= {})[part] = val; }
      }
      // assignment: a class / section / branch is looked up under its parent (the new one, else the current one)
      for (const k of ASG_KEYS[kind]) {
        const c = cols.find((x) => x.key === k);
        const raw = (v[k] ?? '').trim();
        if (!c || !raw) continue;
        const parentKey = c.ref ? ENTITIES[c.ref].parentRef?.field : undefined;
        const parentId = parentKey ? (asg[parentKey] ?? (av?.[parentKey] != null ? String(av[parentKey]) : null)) : null;
        const val = await resolve(u, c, raw, date, errors, parentId);
        if (!same(val, av?.[k])) asg[k] = val;
      }
      let actionId: string | null = null;
      if ((v.action ?? '').trim()) {
        const [a] = await sql`select a.id from action a join action_f f on f.id = a.id and ${date}::date between f.effective_start_date and f.effective_end_date
          where a.enterprise_id = ${u.enterpriseId} and f.person_category = ${kind} and f.active_flag = 'Y' and (upper(f.name) = upper(${v.action.trim()}) or upper(a.code) = upper(${v.action.trim()})) limit 1`;
        if (!a) errors.push(`Action "${v.action}" was not found`);
        else actionId = String(a.id);
      }
      if (errors.length) throw new Error(errors.join('; '));
      const personChange = Object.keys(person).length > 0 || dob !== undefined || Object.keys(attrs).length > 0;
      const contactChange = Object.keys(contacts).length > 0;
      const asgChange = Object.keys(asg).length > 0 || !!actionId;
      const what = [personChange && `personal (${[...Object.keys(person), ...(dob !== undefined ? ['date_of_birth'] : []), ...Object.keys(attrs)].map((k) => cols.find((c) => c.key === k || c.af?.code === k)?.header ?? k).join(', ')})`,
        contactChange && `parents (${Object.keys(contacts).map((x) => x.toLowerCase()).join(', ')})`,
        asgChange && `assignment (${[...Object.keys(asg).map((k) => cols.find((c) => c.key === k)?.header ?? k), ...(actionId ? [v.action] : [])].join(', ')})`].filter(Boolean).join('; ');
      if (!personChange && !contactChange && !asgChange) { message = mode ? 'No change – the row matches the record' : 'Not changed'; checked.push({ row: r.row, name, values: v, ok: true, errors: [] }); if (!dryRun) results.push({ row: r.row, name, number, personId, ok: true, message }); continue; }
      if (!mode) throw new Error(`Changes found in ${what} – choose Correct or Update in Change Type`);
      if (mode === 'CORRECT' && actionId && !asgChange) throw new Error('Correct with an Action: change the assignment values to correct, or use Update for a new action');
      if (personChange && !pv) throw new Error(`No personal details version is effective on ${date}`);
      if ((personChange || contactChange) && !personPriv) throw new Error('You may not change personal details');
      if (asgChange && !actionPriv) throw new Error('You may not record assignment actions');
      if ('first_name' in person && !person.first_name) throw new Error('First Name cannot be cleared');
      for (const [f, label] of [['weight_kg', 'Weight (kg)'], ['height_cm', 'Height (cm)']] as const)
        if (person[f] != null && (Number(person[f]) <= 0 || Number(person[f]) > 300)) throw new Error(`${label} must be above 0 and up to 300`);
      if (dob && dob > today) throw new Error('Date of Birth is in the future');
      for (const [rel, c] of Object.entries(contacts)) if (!cur.contacts[rel] && !c.name) throw new Error(`${rel[0] + rel.slice(1).toLowerCase()} Name is needed to add the ${rel.toLowerCase()}`);

      // assignment first (its own checks: action rules, class / section, academic year …)
      const done: string[] = [];
      if (asgChange) {
        const o: Record<string, string | null> = { ...asg, effective_date: date, mode };
        if (kind === 'STUDENT' && ('class_id' in asg || 'section_id' in asg)) {
          o.class_id = asg.class_id ?? (av?.class_id != null ? String(av.class_id) : null);
          o.section_id = asg.section_id ?? null;
          if (!o.section_id) throw new Error('Section: enter the section of the new class');
        }
        for (const k of ['class_id', 'section_id', 'fee_frequency_code', 'business_unit_id']) if (k in asg && !asg[k] && !(k === 'section_id' && o.section_id)) throw new Error(`${cols.find((c) => c.key === k)?.header ?? k} cannot be cleared`);
        o.action_id = actionId ?? (mode === 'CORRECT' ? (av?.action_id != null ? String(av.action_id) : null) : String((await actionByType(u.enterpriseId, kind, 'ASSIGNMENT_CHANGE', date))?.id ?? ''));
        if (!o.action_id) throw new Error('Choose the Action');
        const res = await applyAssignmentAction(u, kind, cur.person_id, o, { keepCurrent: true, dryRun });
        done.push(dryRun ? `${res.action.name} (${mode === 'CORRECT' ? 'correct' : 'from ' + date})` : res.msg);
      }
      if (personChange || contactChange) {
        if (personChange) await assertStudentEdit(u, kind, 'PERSONAL');
        if (contactChange) await assertStudentEdit(u, kind, 'CONTACTS');
        try {
          await sql.begin(async (tx) => {
            if (Object.keys(person).length || Object.keys(attrs).length) {
              const merged = { ...(pv?.attributes ?? {}), ...attrs };
              for (const [k, x] of Object.entries(attrs)) if (x === null) delete merged[k];
              await dtChange(tx, 'person', cur.person_id, date, mode, { ...person, ...(Object.keys(attrs).length ? { attributes: merged } : {}) }, u.username);
            }
            if (dob !== undefined) await tx`update person set date_of_birth = ${dob} where id = ${cur.person_id}`;
            for (const [rel, c] of Object.entries(contacts)) {
              const ex = cur.contacts[rel];
              if (ex) {
                if ('name' in c && !c.name) await tx`delete from person_contact where id = ${ex.id}`;
                else await tx`update person_contact set ${tx({ ...c, last_updated_by: u.username, last_update_date: new Date() })} where id = ${ex.id}`;
              } else {
                const hasPrimary = Object.values(cur.contacts).some((x) => x.primary_flag === 'Y');
                await tx`insert into person_contact ${tx({ person_id: cur.person_id, relationship_code: rel, name: c.name, phone: c.phone ?? null, email: c.email ?? null, occupation: c.occupation ?? null, primary_flag: hasPrimary ? 'N' : 'Y', created_by: u.username })}`;
              }
            }
            if (dryRun) throw new DryRun();
          });
        } catch (e) { if (!(e instanceof DryRun)) throw e; }
        if (!dryRun && kind === 'STUDENT') await studentChanged(u, cur.person_id, personChange ? 'PERSONAL' : 'CONTACTS', `${mode === 'CORRECT' ? 'corrected' : 'updated'} from Excel (${what})`);
        done.push(`${mode === 'CORRECT' ? 'Corrected' : `Updated from ${date}`}: ${[personChange && 'personal details', contactChange && 'parents'].filter(Boolean).join(' and ')}`);
      }
      message = dryRun ? `${mode === 'CORRECT' ? 'Correct' : 'Update'} – ${what}` : done.join(' ');
      checked.push({ row: r.row, name, values: { ...v, _what: message }, ok: true, errors: [] });
      if (!dryRun) results.push({ row: r.row, name, number, personId, ok: true, message });
    } catch (e) {
      const m = (e as Error).message;
      checked.push({ row: r.row, name, values: v, ok: false, errors: [m] });
      if (!dryRun) results.push({ row: r.row, name, number, personId, ok: false, message: m });
    }
  }
  return { checked, results };
}
