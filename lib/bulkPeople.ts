import 'server-only';
import ExcelJS from 'exceljs';
import { sql } from './db';
import type { SessionUser } from './auth';
import { ENTITIES } from './entities';
import { hireInTx, type HireExtras } from './hire';
import { submitHire } from './hireSubmit';
import { needsApproval } from './approvals';
import { hireFacts } from './approvalFacts';
import { activeFields, parseAttributes } from './fields';
import { enforceRequired, requiredFields, hiddenFields } from './fieldRules';
import { tempPassword } from './siblings';
import { todayISO } from './util';
import type { PersonKind } from './people';

/*
 * Bulk upload of students / staff from an Excel sheet:
 *   1. download the template (one column per field, drop-down lists, a Read me sheet)
 *   2. upload it: every row is checked by doing the admission / hire and rolling it back
 *   3. import the rows that passed, one by one (a failing row does not stop the others)
 * The rules of the forms apply: mandatory / hidden fields, additional fields, approval of staff hires.
 */

type ColType = 'text' | 'date' | 'number' | 'lookup' | 'ref' | 'yesno' | 'unit' | 'staffno' | 'studentno' | 'roles' | 'primary' | 'year';
export type Col = { key: string; header: string; type: ColType; required?: boolean; lookup?: string; ref?: string; parent?: string; note?: string; page?: string };

const P = (page: string) => (c: Col): Col => ({ ...c, page });
const person = (kind: PersonKind): Col[] => ([
  { key: 'first_name', header: 'First Name', type: 'text', required: true },
  { key: 'middle_name', header: 'Middle Name', type: 'text' },
  { key: 'last_name', header: 'Last Name / Initial', type: 'text' },
  { key: 'date_of_birth', header: 'Date of Birth', type: 'date' },
  { key: 'gender_code', header: 'Gender', type: 'lookup', lookup: 'GENDER' },
  { key: 'blood_group_code', header: 'Blood Group', type: 'lookup', lookup: 'BLOOD_GROUP' },
  { key: 'nationality_code', header: 'Nationality', type: 'lookup', lookup: 'NATIONALITY' },
  { key: 'religion_code', header: 'Religion', type: 'lookup', lookup: 'RELIGION' },
  { key: 'mother_tongue_code', header: 'Mother Tongue', type: 'lookup', lookup: 'MOTHER_TONGUE' },
  { key: 'phone', header: 'Mobile', type: 'text' },
  { key: 'email', header: 'Email', type: 'text' },
  { key: 'address_line1', header: 'Address Line 1', type: 'text' },
  { key: 'address_line2', header: 'Address Line 2', type: 'text' },
  { key: 'city', header: 'City', type: 'text' },
  { key: 'state_code', header: 'State', type: 'lookup', lookup: 'STATE' },
  { key: 'postal_code', header: 'Postal Code', type: 'text' },
  { key: 'emergency_contact_name', header: 'Emergency Contact Name', type: 'text' },
  { key: 'emergency_contact_phone', header: 'Emergency Contact Phone', type: 'text' },
  ...(kind === 'STUDENT' ? [{ key: 'weight_kg', header: 'Weight (kg)', type: 'number' } as Col, { key: 'height_cm', header: 'Height (cm)', type: 'number' } as Col] : []),
  { key: 'medical_notes', header: 'Medical Notes', type: 'text' },
] as Col[]).map(P(kind));

const ids: Col[] = [
  { key: 'id1_type', header: 'ID Type', type: 'lookup', lookup: 'IDENTIFICATION_TYPE', required: true, note: 'e.g. Aadhaar, Passport' },
  { key: 'id1_number', header: 'ID Number', type: 'text', required: true },
];

export const COLUMNS: Record<PersonKind, Col[]> = {
  STUDENT: [
    ...person('STUDENT'),
    ...[
      { key: 'hire_date', header: 'Admission Date', type: 'date', required: true },
      { key: 'business_unit_id', header: 'Business Unit', type: 'ref', ref: 'business-units', required: true },
      { key: 'branch_id', header: 'Branch', type: 'ref', ref: 'branches', parent: 'business_unit_id', required: true },
      { key: 'class_id', header: 'Class', type: 'ref', ref: 'classes', parent: 'branch_id', required: true },
      { key: 'section_id', header: 'Section', type: 'ref', ref: 'sections', parent: 'class_id', required: true },
      { key: 'academic_year_id', header: 'Academic Year', type: 'year', note: 'empty = the year of the admission date' },
      { key: 'student_grade_id', header: 'Grade / Level', type: 'ref', ref: 'student-grades' },
      { key: 'fee_frequency_code', header: 'Fee Frequency', type: 'lookup', lookup: 'FEE_FREQUENCY', required: true },
      { key: 'fee_amount', header: 'Fee Amount', type: 'number', note: 'per installment; empty = from Fee Structures' },
      { key: 'generate_fees', header: 'Generate Fees', type: 'yesno', note: 'Y (default) or N' },
    ].map((c) => P('STUDENT_ASSIGNMENT')(c as Col)),
    ...ids,
    ...['Father', 'Mother', 'Guardian'].flatMap((r) => [
      { key: `${r.toLowerCase()}_name`, header: `${r} Name`, type: 'text' }, { key: `${r.toLowerCase()}_phone`, header: `${r} Mobile`, type: 'text' },
      { key: `${r.toLowerCase()}_email`, header: `${r} Email`, type: 'text' }, { key: `${r.toLowerCase()}_occupation`, header: `${r} Occupation`, type: 'text' },
    ].map((c) => P('STUDENT_PARENTS')(c as Col))),
    { key: 'primary_contact', header: 'Primary Contact', type: 'primary', note: 'Father (default), Mother or Guardian' },
    { key: 'parent_login', header: 'Create Parent Login', type: 'yesno', note: 'Y (default) or N – user name = primary contact mobile' },
    { key: 'sibling', header: 'Sibling Student No.', type: 'studentno', note: 'a brother / sister already studying with us (optional)' },
  ],
  STAFF: [
    ...person('STAFF'),
    ...[
      { key: 'hire_date', header: 'Hire Date', type: 'date', required: true },
      { key: 'legal_employer_id', header: 'Legal Employer', type: 'ref', ref: 'legal-employers' },
      { key: 'business_unit_id', header: 'Business Unit', type: 'ref', ref: 'business-units', required: true },
      { key: 'branch_id', header: 'Branch', type: 'ref', ref: 'branches', parent: 'business_unit_id' },
      { key: 'location_id', header: 'Location', type: 'ref', ref: 'locations' },
      { key: 'department_id', header: 'Department', type: 'ref', ref: 'departments' },
      { key: 'job_id', header: 'Job', type: 'ref', ref: 'jobs' },
      { key: 'position_id', header: 'Position', type: 'ref', ref: 'positions' },
      { key: 'staff_grade_id', header: 'Grade', type: 'ref', ref: 'staff-grades' },
      { key: 'employment_type_code', header: 'Employment Type', type: 'lookup', lookup: 'EMPLOYMENT_TYPE' },
      { key: 'employment_category_code', header: 'Employment Category', type: 'lookup', lookup: 'EMPLOYMENT_CATEGORY' },
      { key: 'payroll_status_code', header: 'Payroll Status', type: 'lookup', lookup: 'PAYROLL_STATUS' },
      { key: 'manager_person_id', header: 'Manager Staff No.', type: 'staffno' },
      { key: 'pb_value', header: 'Probation Period', type: 'number', note: 'a number; unit in the next column' },
      { key: 'pb_unit', header: 'Probation Unit', type: 'unit', note: 'Days or Months' },
      { key: 'nt_value', header: 'Notice Period', type: 'number' },
      { key: 'nt_unit', header: 'Notice Unit', type: 'unit', note: 'Days or Months' },
    ].map((c) => P('STAFF_ASSIGNMENT')(c as Col)),
    ...ids,
    { key: 'create_login', header: 'Create Login', type: 'yesno', note: 'Y or N (default) – a temporary password is made' },
    { key: 'login_roles', header: 'Login Roles', type: 'roles', note: 'Staff (default), Class Incharge, Accountant – comma separated' },
  ],
};

/** The columns of the template: hidden fields left out, mandatory ones marked, additional fields added. */
export async function templateColumns(enterpriseId: string, kind: PersonKind) {
  const pages = kind === 'STUDENT' ? ['STUDENT', 'STUDENT_ASSIGNMENT', 'STUDENT_PARENTS'] : ['STAFF', 'STAFF_ASSIGNMENT'];
  const hidden = new Set<string>(), required = new Set<string>();
  for (const pg of pages) {
    for (const f of await hiddenFields(enterpriseId, pg)) hidden.add(`${pg}|${f.name}`);
    for (const f of await requiredFields(enterpriseId, pg)) required.add(`${pg}|${f.name}`);
  }
  const cols = COLUMNS[kind].filter((c) => !(c.page && hidden.has(`${c.page}|${c.key}`)) && !(c.key === 'pb_unit' && hidden.has('STAFF_ASSIGNMENT|pb_value')))
    .map((c) => ({ ...c, required: c.required || (!!c.page && required.has(`${c.page}|${c.key}`)) }));
  for (const ctx of [kind, `${kind}_ASSIGNMENT`]) {
    for (const f of await activeFields(enterpriseId, ctx)) {
      cols.push({ key: `af_${f.field_code}`, header: f.label, type: f.data_type === 'LOOKUP' ? 'lookup' : f.data_type === 'DATE' ? 'date' : f.data_type === 'NUMBER' ? 'number' : f.data_type === 'YESNO' ? 'yesno' : 'text',
        lookup: f.lookup_type ?? undefined, required: f.required_flag === 'Y', note: f.help_text ?? 'additional field', page: ctx });
    }
  }
  return cols;
}

// ------------------------------------------------------------------ template
async function listValues(enterpriseId: string, c: Col, date: string): Promise<string[]> {
  if (c.type === 'lookup' && c.lookup) return (await sql`select meaning from lookup_value where lookup_type = ${c.lookup} and enabled_flag = 'Y' and ${date}::date between start_date and end_date order by display_seq, meaning`).map((r) => r.meaning as string);
  if (c.type === 'ref' && c.ref) {
    const e = ENTITIES[c.ref];
    return (await sql`select distinct f.name from ${sql(e.table)} b join ${sql(e.table + '_f')} f on f.id = b.id and ${date}::date between f.effective_start_date and f.effective_end_date
      where b.enterprise_id = ${enterpriseId} order by f.name`).map((r) => r.name as string);
  }
  if (c.type === 'year') return (await sql`select name from academic_year where enterprise_id = ${enterpriseId} order by start_date desc`).map((r) => r.name as string);
  if (c.type === 'yesno') return ['Y', 'N'];
  if (c.type === 'unit') return ['Days', 'Months'];
  if (c.type === 'primary') return ['Father', 'Mother', 'Guardian'];
  return [];
}

const colLetter = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export async function buildTemplate(enterpriseId: string, kind: PersonKind) {
  const cols = await templateColumns(enterpriseId, kind);
  const date = todayISO();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind === 'STUDENT' ? 'Students' : 'Staff', { views: [{ state: 'frozen', ySplit: 1 }] });
  const lists = wb.addWorksheet('Lists');
  const readme = wb.addWorksheet('Read me');
  ws.columns = cols.map((c) => ({ header: `${c.header}${c.required ? ' *' : ''}`, key: c.key, width: Math.max(14, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cols[i - 1].required ? 'FFB45309' : 'FF334155' } }; });
  let li = 0;
  for (const [i, c] of cols.entries()) {
    if (c.type === 'date') ws.getColumn(i + 1).numFmt = 'dd-mmm-yyyy';
    if (['text', 'number'].includes(c.type) && /phone|mobile|postal|number/i.test(c.key + c.header)) ws.getColumn(i + 1).numFmt = '@';
    const vals = await listValues(enterpriseId, c, date);
    if (!vals.length) continue;
    const L = colLetter(li++);
    lists.getCell(`${L}1`).value = c.header; lists.getCell(`${L}1`).font = { bold: true };
    vals.forEach((v, k) => { lists.getCell(`${L}${k + 2}`).value = v; });
    lists.getColumn(L).width = Math.max(16, c.header.length + 4);
    for (let r = 2; r <= 1001; r++) ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$${L}$2:$${L}$${vals.length + 1}`], showErrorMessage: false };
  }
  readme.columns = [{ header: 'Column', key: 'h', width: 28 }, { header: 'Mandatory', key: 'r', width: 11 }, { header: 'What to enter', key: 'n', width: 80 }];
  readme.getRow(1).font = { bold: true };
  const how: Record<ColType, string> = {
    text: 'text', date: 'a date, e.g. 15-04-2012 or 2012-04-15', number: 'a number', lookup: 'a value from the list (name or code)', ref: 'the name or code (see the Lists sheet)',
    yesno: 'Y or N', unit: 'Days or Months', staffno: 'the staff number of the manager', studentno: 'a student number', roles: 'comma separated roles', primary: 'Father, Mother or Guardian', year: 'the academic year name',
  };
  for (const c of cols) readme.addRow({ h: c.header, r: c.required ? 'Yes' : '', n: `${how[c.type]}${c.note ? ` – ${c.note}` : ''}` });
  readme.addRow({});
  readme.addRow({ h: 'How it works', n: `Fill one row per ${kind === 'STUDENT' ? 'student' : 'staff member'} on the first sheet (columns marked * must be filled). Upload the file: every row is checked first, then you import the rows that passed. Up to 1,000 rows per file.` });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ------------------------------------------------------------------ reading an upload
const norm = (s: unknown) => String(s ?? '').replace(/\*/g, '').trim().toLowerCase();
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as any;
    if ('result' in o) return cellText(o.result);
    if ('text' in o) return String(o.text);
    if ('richText' in o) return o.richText.map((x: any) => x.text).join('');
    if ('hyperlink' in o) return String(o.text ?? o.hyperlink);
  }
  return String(v).trim();
}

export function toISODate(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/](\d{4})$/);
  if (m && MON.includes(m[2].toLowerCase())) return `${m[3]}-${String(MON.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export type Row = { row: number; values: Record<string, string> };

/** The rows of an uploaded workbook (first sheet), keyed by column. */
export async function readUpload(enterpriseId: string, kind: PersonKind, data: Buffer): Promise<Row[]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('The file could not be read – upload the Excel (.xlsx) template.'); }
  const ws = wb.worksheets.find((w) => !['lists', 'read me'].includes(w.name.toLowerCase()));
  if (!ws) throw new Error('The workbook has no sheet with data.');
  const cols = await templateColumns(enterpriseId, kind);
  const all = [...COLUMNS[kind], ...cols];
  const byHeader = new Map<string, string>();
  for (const c of all) { byHeader.set(norm(c.header), c.key); byHeader.set(norm(c.key), c.key); }
  const head: (string | null)[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { head[i] = byHeader.get(norm(cellText(cell.value))) ?? null; });
  if (!head.some((h) => h === 'first_name')) throw new Error('The first row must hold the column names of the template (First Name, …). Download the template and fill it in.');
  const rows: Row[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values: Record<string, string> = {};
    r.eachCell({ includeEmpty: false }, (cell, i) => { const k = head[i]; if (k) values[k] = cellText(cell.value); });
    if (Object.values(values).some((v) => v)) rows.push({ row: n, values });
  });
  if (!rows.length) throw new Error('The sheet has no rows to upload.');
  if (rows.length > 1000) throw new Error(`The sheet has ${rows.length} rows – upload at most 1,000 at a time.`);
  return rows;
}

// ------------------------------------------------------------------ turning a row into the form
export async function refId(enterpriseId: string, entityKey: string, v: string, date: string, parent?: { field: string; id: string | null }) {
  const e = ENTITIES[entityKey];
  const rows = await sql`select b.id from ${sql(e.table)} b join ${sql(e.table + '_f')} f on f.id = b.id and ${date}::date between f.effective_start_date and f.effective_end_date
    where b.enterprise_id = ${enterpriseId} and (upper(b.code) = upper(${v}) or upper(f.name) = upper(${v})) ${parent?.id ? sql`and f.${sql(parent.field)} = ${parent.id}` : sql``} limit 2`;
  if (rows.length === 1) return String(rows[0].id);
  return rows.length ? 'MANY' : null;
}

/** Form values (as on Add Student / Hire Staff) from a row; problems found are listed. */
export async function rowToForm(u: SessionUser, kind: PersonKind, r: Row) {
  const cols = [...COLUMNS[kind], ...(await templateColumns(u.enterpriseId, kind)).filter((c) => c.key.startsWith('af_'))];
  const v = r.values;
  const o: Record<string, string | null> = {};
  const errors: string[] = [];
  const date = toISODate(v.hire_date ?? '') ?? (v.hire_date ? '' : todayISO());
  if (v.hire_date && !date) errors.push(`${kind === 'STUDENT' ? 'Admission' : 'Hire'} Date "${v.hire_date}" is not a date`);
  o.hire_date = date || todayISO();
  for (const c of cols) {
    const raw = (v[c.key] ?? '').trim();
    if (!raw) { o[c.key] = null; continue; }
    switch (c.type) {
      case 'date': { const d = toISODate(raw); if (!d) errors.push(`${c.header} "${raw}" is not a date`); o[c.key] = d; break; }
      case 'number': if (Number.isNaN(Number(raw))) errors.push(`${c.header} "${raw}" is not a number`); o[c.key] = raw; break;
      case 'yesno': o[c.key] = /^(y|yes|true|1)$/i.test(raw) ? 'Y' : /^(n|no|false|0)$/i.test(raw) ? 'N' : (errors.push(`${c.header}: use Y or N`), null); break;
      case 'unit': o[c.key] = /^m/i.test(raw) ? 'MONTHS' : 'DAYS'; break;
      case 'primary': o[c.key] = ['FATHER', 'MOTHER', 'GUARDIAN'].find((x) => x === raw.toUpperCase()) ?? (errors.push('Primary Contact: Father, Mother or Guardian'), 'FATHER'); break;
      case 'lookup': {
        const [l] = await sql`select lookup_code from lookup_value where lookup_type = ${c.lookup!} and enabled_flag = 'Y' and (upper(lookup_code) = upper(${raw}) or upper(meaning) = upper(${raw})) limit 1`;
        if (!l) errors.push(`${c.header} "${raw}" is not in the list`);
        o[c.key] = l ? (l.lookup_code as string) : null; break;
      }
      case 'ref': {
        if (c.parent && !o[c.parent] && (v[c.parent] ?? '').trim()) { o[c.key] = null; break; } // its parent was not found – reported there
        const parentField = c.parent ? ENTITIES[c.ref!].parentRef?.field : undefined;
        const id = await refId(u.enterpriseId, c.ref!, raw, o.hire_date, parentField && c.parent ? { field: parentField, id: o[c.parent] ?? null } : undefined);
        if (!id) errors.push(`${c.header} "${raw}" was not found${c.parent && o[c.parent] ? ' under the chosen parent' : ''} on ${o.hire_date}`);
        if (id === 'MANY') errors.push(`${c.header} "${raw}" matches more than one – use the code`);
        o[c.key] = id && id !== 'MANY' ? id : null; break;
      }
      case 'year': {
        const [y] = await sql`select id from academic_year where enterprise_id = ${u.enterpriseId} and (upper(name) = upper(${raw}) or upper(code) = upper(${raw}))`;
        if (!y) errors.push(`Academic Year "${raw}" was not found`);
        o[c.key] = y ? String(y.id) : null; break;
      }
      case 'staffno': {
        const [m] = await sql`select person_id from assignment where enterprise_id = ${u.enterpriseId} and assignment_type = 'STAFF' and upper(assignment_number) = upper(${raw})`;
        if (!m) errors.push(`Manager staff number "${raw}" was not found`);
        o[c.key] = m ? String(m.person_id) : null; break;
      }
      case 'studentno': {
        const [s] = await sql`select person_id from assignment where enterprise_id = ${u.enterpriseId} and assignment_type = 'STUDENT' and upper(assignment_number) = upper(${raw})`;
        if (!s) errors.push(`Sibling student number "${raw}" was not found`);
        o[c.key] = s ? String(s.person_id) : null; break;
      }
      case 'roles': o[c.key] = raw; break;
      default: o[c.key] = raw;
    }
  }
  if (o.date_of_birth && o.date_of_birth > todayISO()) errors.push('Date of Birth is in the future');
  if (kind === 'STUDENT') {
    if (!o.generate_fees) o.generate_fees = 'Y';
    if (o.generate_fees === 'N') o.generate_fees = null;
    o.parent_login = o.parent_login === 'N' ? null : 'Y';
    if (!o.primary_contact) o.primary_contact = 'FATHER';
  }
  if (kind === 'STAFF') {
    if (o.pb_value && !o.pb_unit) o.pb_unit = 'MONTHS';
    if (o.nt_value && !o.nt_unit) o.nt_unit = 'DAYS';
  }
  for (const c of cols) if (c.required && !o[c.key] && !(v[c.key] ?? '').trim() && !errors.some((e) => e.startsWith(c.header))) errors.push(`${c.header} is required`);
  return { o, errors };
}

const formData = (o: Record<string, string | null>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) fd.append(k, v); return fd; };

/** Everything the hire / admission needs from a row (also checks mandatory fields and additional fields). */
async function prepare(u: SessionUser, kind: PersonKind, o: Record<string, string | null>, withPassword: boolean) {
  const fd = formData(o);
  await enforceRequired(u.enterpriseId, kind, fd, { skip: ['photo'] });
  await enforceRequired(u.enterpriseId, `${kind}_ASSIGNMENT`, fd);
  if (kind === 'STUDENT') await enforceRequired(u.enterpriseId, 'STUDENT_PARENTS', fd);
  const roleMap: Record<string, string> = { staff: 'STAFF', 'class incharge': 'INCHARGE', incharge: 'INCHARGE', accountant: 'ACCOUNTANT' };
  const loginRoles = (o.login_roles ?? 'Staff').split(',').map((x) => roleMap[x.trim().toLowerCase()] ?? x.trim().toUpperCase()).filter(Boolean);
  const form = { ...o };
  if (kind === 'STAFF') form.login_password = o.create_login === 'Y' ? (withPassword ? tempPassword() : 'checking-only') : null;
  const x: HireExtras = {
    photo: null, attributes: await parseAttributes(u.enterpriseId, kind, fd), loginRoles,
    assignmentAttributes: await parseAttributes(u.enterpriseId, `${kind}_ASSIGNMENT`, fd),
    siblings: kind === 'STUDENT' && o.sibling ? { answered: true, has: true, rows: [{ person_id: o.sibling, name: null, date_of_birth: null, gender_code: null, school_name: null, standard: null }] } : undefined,
  };
  return { form, x };
}

export type Checked = { row: number; name: string; values: Record<string, string>; o?: Record<string, string | null>; ok: boolean; errors: string[] };

/** Check every row: resolve the values, then do the admission / hire and roll it back. */
export async function checkRows(u: SessionUser, kind: PersonKind, rows: Row[]): Promise<Checked[]> {
  class DryRun extends Error {}
  const out: Checked[] = [];
  const seenIds = new Map<string, number>();
  for (const r of rows) {
    const name = [r.values.first_name, r.values.last_name].filter(Boolean).join(' ') || '(no name)';
    const { o, errors } = await rowToForm(u, kind, r);
    const idKey = `${o.id1_type}|${(o.id1_number ?? '').replace(/[\s-]/g, '').toUpperCase()}`;
    if (o.id1_number && seenIds.has(idKey)) errors.push(`The same ID number is on row ${seenIds.get(idKey)}`);
    else if (o.id1_number) seenIds.set(idKey, r.row);
    if (!errors.length) {
      try {
        const { form, x } = await prepare(u, kind, o, false);
        await sql.begin(async (tx) => { await hireInTx(tx, u, kind, form, x); throw new DryRun(); });
      } catch (e) {
        if (!(e instanceof DryRun)) errors.push((e as Error).message);
      }
    }
    out.push({ row: r.row, name, values: r.values, o, ok: !errors.length, errors });
  }
  return out;
}

export type Result = { row: number; name: string; ok: boolean; number?: string; personId?: string; login?: string; password?: string; message: string };

/** Import the rows that passed the check, one by one. */
export async function importRows(u: SessionUser, kind: PersonKind, rows: Checked[]): Promise<Result[]> {
  const out: Result[] = [];
  for (const r of rows.filter((x) => x.ok && x.o)) {
    try {
      const { form, x } = await prepare(u, kind, r.o!, true);
      if (kind === 'STAFF' && (await needsApproval(u.enterpriseId, 'STAFF_HIRE', await hireFacts(form)))) {
        const s = await submitHire(u, kind, form, x, 'STAFF_HIRE');
        const pid = String(s.to ?? '').match(/^\/staff\/(\d+)/)?.[1];
        if (pid) {
          // the rule needed nobody's approval: hired straight away
          const [a] = await sql`select assignment_number from assignment where person_id = ${pid} and assignment_type = 'STAFF'`;
          const lg = String(s.msg ?? '').match(/Login user name: ([^\s]+?)\./)?.[1];
          out.push({ row: r.row, name: r.name, ok: true, personId: pid, number: a?.assignment_number, message: s.msg ?? '', login: lg, password: lg ? form.login_password ?? undefined : undefined });
        } else out.push({ row: r.row, name: r.name, ok: true, message: `${s.msg ?? 'Sent for approval'} The staff number and login are given when it is approved.`, login: form.login_password ? '(after approval)' : undefined, password: form.login_password ?? undefined });
        continue;
      }
      let res = { personId: '', msg: '' };
      await sql.begin(async (tx) => { res = await hireInTx(tx, u, kind, form, x); });
      const [a] = await sql`select assignment_number from assignment where person_id = ${res.personId} and assignment_type = ${kind}`;
      const staffLogin = res.msg.match(/Login user name: ([^\s]+?)\./)?.[1];
      const parent = res.msg.match(/Parent login: user name (\S+?),? (?:temporary password (\S+?) )?/);
      out.push({ row: r.row, name: r.name, ok: true, personId: String(res.personId), number: a?.assignment_number, message: res.msg,
        login: (staffLogin ?? parent?.[1] ?? res.msg.match(/parent login (\S+?) /)?.[1])?.replace(/[.,]$/, ""), password: staffLogin ? form.login_password ?? undefined : parent?.[2] });
    } catch (e) {
      out.push({ row: r.row, name: r.name, ok: false, message: (e as Error).message });
    }
  }
  return out;
}

/** The check / result as an Excel file. */
export async function reportWorkbook(kind: PersonKind, checked: Checked[], results: Result[] | null) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(results ? 'Results' : 'Check');
  if (results) {
    ws.columns = [{ header: 'Row', key: 'row', width: 6 }, { header: 'Name', key: 'name', width: 28 }, { header: 'Status', key: 's', width: 10 },
      { header: kind === 'STUDENT' ? 'Student No.' : 'Staff No.', key: 'number', width: 22 }, { header: 'Login', key: 'login', width: 18 }, { header: 'Temporary Password', key: 'password', width: 20 }, { header: 'Message', key: 'message', width: 90 }];
    for (const r of results) ws.addRow({ ...r, s: r.ok ? 'Done' : 'Failed' });
    for (const c of checked.filter((x) => !x.ok)) ws.addRow({ row: c.row, name: c.name, s: 'Skipped', message: c.errors.join('; ') });
  } else {
    ws.columns = [{ header: 'Row', key: 'row', width: 6 }, { header: 'Name', key: 'name', width: 28 }, { header: 'Status', key: 's', width: 10 }, { header: 'Problems', key: 'e', width: 100 }];
    for (const c of checked) ws.addRow({ row: c.row, name: c.name, s: c.ok ? 'Ready' : 'Error', e: c.errors.join('; ') });
  }
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
