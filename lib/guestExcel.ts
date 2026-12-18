import 'server-only';
import ExcelJS from 'exceljs';
import { sql } from './db';
import type { SessionUser } from './auth';
import { normId } from './identifiers';
import { nextGuestNumber } from './cmpGuests';
import { todayISO } from './util';

/*
 * Guest participants from Excel: one sheet, one row per guest. A row with a Guest Number updates that
 * guest; otherwise the identity number (or name + date of birth + school) finds an existing guest to
 * update, else a new guest is created. Unknown schools are added. Rows are checked first (nothing saved),
 * then imported.
 */

type Col = { key: string; header: string; required?: boolean; width?: number; help: string };
export const GUEST_COLS: Col[] = [
  { key: 'guest_number', header: 'Guest Number', width: 14, help: 'Leave empty for a new guest. Filled in (e.g. GST-0012) = update that guest.' },
  { key: 'school', header: 'School', required: true, width: 28, help: 'Name of the other school. A school not yet in the list is added.' },
  { key: 'school_place', header: 'School Place', width: 16, help: 'Town / city of the school (used when the school is new).' },
  { key: 'full_name', header: 'Full Name', required: true, width: 26, help: 'Participant’s full name.' },
  { key: 'date_of_birth', header: 'Date of Birth', required: true, width: 14, help: 'DD/MM/YYYY (or an Excel date). Age categories use it.' },
  { key: 'gender', header: 'Gender', required: true, width: 10, help: 'Pick from the list (Male / Female …).' },
  { key: 'id_type', header: 'Identity Type', width: 18, help: 'Aadhaar, Birth Certificate, Passport … (pick from the list).' },
  { key: 'id_number', header: 'Identity Number', width: 18, help: 'One guest per identity number. Aadhaar must be 12 digits.' },
  { key: 'standard', header: 'Standard / Class', width: 14, help: 'e.g. 5th Std.' },
  { key: 'weight_kg', header: 'Weight (kg)', width: 11, help: 'Number, e.g. 28.5' },
  { key: 'height_cm', header: 'Height (cm)', width: 11, help: 'Number, e.g. 132' },
  { key: 'contact_name', header: 'Parent / Contact Name', width: 22, help: '' },
  { key: 'phone', header: 'Contact Phone', width: 14, help: '' },
  { key: 'notes', header: 'Notes', width: 24, help: '' },
];

const norm = (s: unknown) => String(s ?? '').replace(/\*/g, '').trim().toLowerCase();
const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') { const o = v as any; if ('result' in o) return text(o.result); if ('text' in o) return String(o.text); if ('richText' in o) return o.richText.map((x: any) => x.text).join(''); }
  return String(v).trim();
};
const letter = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

async function lookups() {
  const rows = await sql`select lookup_type, lookup_code, meaning from lookup_value where lookup_type in ('GENDER', 'IDENTIFICATION_TYPE') and enabled_flag = 'Y' order by display_seq, meaning`;
  type LV = { lookup_code: string; meaning: string };
  return { gender: rows.filter((r) => r.lookup_type === 'GENDER') as unknown as LV[], idType: rows.filter((r) => r.lookup_type === 'IDENTIFICATION_TYPE') as unknown as LV[] };
}

/** The template – empty, or with the guests already recorded (to update them). */
export async function guestWorkbook(enterpriseId: string, withData: boolean, schoolId?: string | null) {
  const L = await lookups();
  const schools = await sql`select id, name, place from cmp_school where enterprise_id = ${enterpriseId} and active_flag = 'Y' order by name`;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Guests', { views: [{ state: 'frozen', ySplit: 1, xSplit: 4 }] });
  const lists = wb.addWorksheet('Lists');
  const readme = wb.addWorksheet('Read me');
  ws.columns = GUEST_COLS.map((c) => ({ header: `${c.header}${c.required ? ' *' : ''}`, key: c.key, width: c.width ?? 14 }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GUEST_COLS[i - 1].required ? 'FFB45309' : 'FF334155' } }; });
  let li = 0;
  const addList = (header: string, vals: string[], key: string, strict: boolean) => {
    if (!vals.length) return;
    const Lc = letter(li++);
    lists.getCell(`${Lc}1`).value = header; lists.getCell(`${Lc}1`).font = { bold: true };
    vals.forEach((v, k) => { lists.getCell(`${Lc}${k + 2}`).value = v; });
    lists.getColumn(Lc).width = Math.max(16, header.length + 4);
    const col = GUEST_COLS.findIndex((c) => c.key === key) + 1;
    for (let r = 2; r <= 1001; r++) ws.getCell(r, col).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$${Lc}$2:$${Lc}$${vals.length + 1}`], showErrorMessage: strict };
  };
  addList('Gender', L.gender.map((g) => g.meaning), 'gender', true);
  addList('Identity Type', L.idType.map((g) => g.meaning), 'id_type', true);
  addList('Schools', schools.map((s) => s.name), 'school', false);
  const dobCol = GUEST_COLS.findIndex((c) => c.key === 'date_of_birth') + 1;
  ws.getColumn(dobCol).numFmt = 'dd/mm/yyyy';
  ws.getColumn(GUEST_COLS.findIndex((c) => c.key === 'id_number') + 1).numFmt = '@';
  ws.getColumn(GUEST_COLS.findIndex((c) => c.key === 'phone') + 1).numFmt = '@';
  if (withData) {
    const rows = await sql`select g.*, s.name school, s.place school_place,
        (select meaning from lookup_value where lookup_type = 'GENDER' and lookup_code = g.gender_code) gender,
        (select meaning from lookup_value where lookup_type = 'IDENTIFICATION_TYPE' and lookup_code = g.id_type_code) id_type
      from cmp_guest g left join cmp_school s on s.id = g.school_id where g.enterprise_id = ${enterpriseId} ${schoolId ? sql`and g.school_id = ${schoolId}` : sql``} order by s.name, g.full_name`;
    for (const g of rows) ws.addRow({ ...g, date_of_birth: g.date_of_birth ? new Date(`${g.date_of_birth}T00:00:00Z`) : null, weight_kg: g.weight_kg === null ? null : Number(g.weight_kg), height_cm: g.height_cm === null ? null : Number(g.height_cm) });
  }
  readme.columns = [{ header: 'Column', key: 'c', width: 26 }, { header: 'What to enter', key: 'h', width: 90 }];
  readme.getRow(1).font = { bold: true };
  readme.addRow({ c: 'How it works', h: 'One row per participant. Columns marked * are required. Upload the file: every row is checked first and nothing is saved until you press Import.' });
  readme.addRow({ c: 'Existing guests', h: 'A row is matched to an existing guest by Guest Number, else by identity number, else by name + date of birth + school – and that guest is updated (not added twice).' });
  for (const c of GUEST_COLS) readme.addRow({ c: `${c.header}${c.required ? ' *' : ''}`, h: c.help });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type GuestRow = { row: number; values: Record<string, string> };
export type GuestOutcome = { row: number; name: string; school: string; action: string; ok: boolean; message: string; number?: string };

export async function readGuestUpload(data: Buffer): Promise<GuestRow[]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('The file could not be read – upload the Excel (.xlsx) template.'); }
  const ws = wb.worksheets.find((w) => !['lists', 'read me'].includes(w.name.toLowerCase()));
  if (!ws) throw new Error('The workbook has no sheet with data.');
  const byHeader = new Map<string, string>();
  for (const c of GUEST_COLS) { byHeader.set(norm(c.header), c.key); byHeader.set(norm(c.key), c.key); }
  const head: (string | null)[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { head[i] = byHeader.get(norm(text(cell.value))) ?? null; });
  if (!head.includes('full_name') || !head.includes('school')) throw new Error('The first row must hold the column names of the template (School, Full Name, Date of Birth …). Download the template and fill it in.');
  const rows: GuestRow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values: Record<string, string> = {};
    r.eachCell({ includeEmpty: false }, (cell, i) => { const k = head[i]; if (k) values[k] = text(cell.value); });
    if (!Object.values(values).some((v) => v)) return;
    rows.push({ row: n, values });
  });
  if (!rows.length) throw new Error('The sheet has no participants.');
  if (rows.length > 3000) throw new Error(`The sheet has ${rows.length} rows – upload at most 3,000 at a time.`);
  return rows;
}

/** DD/MM/YYYY, YYYY-MM-DD or an Excel date → YYYY-MM-DD. */
function isoDate(v: string) {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim());
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
const DRY = new Error('dry-run');

/** Check (dryRun) or save the rows, in file order, in one transaction. */
export async function runGuestRows(u: SessionUser, rows: GuestRow[], dryRun: boolean): Promise<GuestOutcome[]> {
  const L = await lookups();
  const pick = (list: { lookup_code: string; meaning: string }[], v: string) => list.find((x) => x.lookup_code.toLowerCase() === v.toLowerCase() || x.meaning.toLowerCase() === v.toLowerCase())?.lookup_code ?? null;
  const out: GuestOutcome[] = [];
  try {
    await sql.begin(async (tx) => {
      const seenIds = new Map<string, number>();
      for (const r of rows) {
        const v = r.values;
        const name = (v.full_name ?? '').trim(), schoolName = (v.school ?? '').trim();
        const res = (ok: boolean, message: string, action = '', number?: string) => out.push({ row: r.row, name, school: schoolName, action, ok, message, number });
        const sp = await tx.savepoint(async (st) => {
          if (!name) throw new Error('Full Name is required');
          if (!schoolName) throw new Error('School is required');
          const dob = v.date_of_birth ? isoDate(v.date_of_birth) : null;
          if (!dob) throw new Error('Date of Birth is required as DD/MM/YYYY');
          if (dob > todayISO()) throw new Error('Date of Birth is in the future');
          const gender = v.gender ? pick(L.gender, v.gender) : null;
          if (!gender) throw new Error(`Gender “${v.gender ?? ''}” is not in the list`);
          let idType: string | null = null, idNo: string | null = null, idNorm: string | null = null;
          if (v.id_number) {
            idType = pick(L.idType, v.id_type || 'Aadhaar');
            if (!idType) throw new Error(`Identity Type “${v.id_type}” is not in the list`);
            idNo = v.id_number.trim(); idNorm = normId(idNo);
            if (idType === 'AADHAAR' && !/^\d{12}$/.test(idNorm)) throw new Error('Aadhaar number must be 12 digits');
            if (idNorm.length < 4) throw new Error('Identity Number is too short');
            const key = `${idType}|${idNorm}`;
            if (seenIds.has(key)) throw new Error(`The same identity number is also on row ${seenIds.get(key)}`);
            seenIds.set(key, r.row);
          }
          const num = (x: string | undefined, what: string, max: number) => { if (!x) return null; const n = Number(x); if (!Number.isFinite(n) || n <= 0 || n > max) throw new Error(`${what} must be a number`); return n; };
          const weight = num(v.weight_kg, 'Weight (kg)', 300), height = num(v.height_cm, 'Height (cm)', 260);
          // school: existing, or added
          let [sc] = await st`select id from cmp_school where enterprise_id = ${u.enterpriseId} and lower(name) = lower(${schoolName})`;
          let newSchool = false;
          if (!sc) { [sc] = await st`insert into cmp_school (enterprise_id, name, place, created_by, last_updated_by) values (${u.enterpriseId}, ${schoolName}, ${v.school_place || null}, ${u.username}, ${u.username}) returning id`; newSchool = true; }
          // existing guest: guest number, identity number, or name + date of birth + school
          let g: any = null;
          if (v.guest_number) { [g] = await st`select id, guest_number from cmp_guest where enterprise_id = ${u.enterpriseId} and upper(guest_number) = upper(${v.guest_number.trim()})`; if (!g) throw new Error(`Guest Number ${v.guest_number} was not found`); }
          if (!g && idNorm) [g] = await st`select id, guest_number from cmp_guest where enterprise_id = ${u.enterpriseId} and id_type_code = ${idType} and id_number_norm = ${idNorm}`;
          if (!g) [g] = await st`select id, guest_number from cmp_guest where enterprise_id = ${u.enterpriseId} and lower(full_name) = lower(${name}) and date_of_birth = ${dob} and school_id = ${sc.id}`;
          if (g && idNorm) {
            const [clash] = await st`select guest_number, full_name from cmp_guest where enterprise_id = ${u.enterpriseId} and id_type_code = ${idType} and id_number_norm = ${idNorm} and id <> ${g.id}`;
            if (clash) throw new Error(`This identity number belongs to ${clash.full_name} (${clash.guest_number})`);
          }
          const vals = { school_id: sc.id, full_name: name, date_of_birth: dob, gender_code: gender, weight_kg: weight, height_cm: height, standard: v.standard || null,
            contact_name: v.contact_name || null, phone: v.phone || null, notes: v.notes || null, last_updated_by: u.username, last_update_date: new Date(),
            ...(idNorm ? { id_type_code: idType, id_number: idNo, id_number_norm: idNorm } : {}) };
          if (g) {
            await st`update cmp_guest set ${st(vals)} where id = ${g.id}`;
            return { action: 'Update', number: g.guest_number as string, msg: `Updates ${g.guest_number}${newSchool ? ` · new school ${schoolName}` : ''}` };
          }
          const no = await nextGuestNumber(st as unknown as typeof sql, u.enterpriseId);
          await st`insert into cmp_guest ${st({ ...vals, enterprise_id: u.enterpriseId, guest_number: no, created_by: u.username })}`;
          return { action: 'Create', number: no, msg: `New guest ${dryRun ? '' : no}${newSchool ? ` · new school ${schoolName}` : ''}`.replace('  ', ' ') };
        }).then((x) => ({ ok: true as const, x }), (e: Error) => ({ ok: false as const, e }));
        if (sp.ok) res(true, sp.x.msg, sp.x.action, dryRun ? undefined : sp.x.number);
        else res(false, sp.e.message.replace(/^.*duplicate key.*$/i, 'Duplicate – already recorded'));
      }
      if (dryRun) throw DRY;
    });
  } catch (e) { if (e !== DRY) throw e; }
  return out;
}
