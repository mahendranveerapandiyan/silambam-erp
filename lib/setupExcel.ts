import 'server-only';
import ExcelJS from 'exceljs';
import { sql, type Tx, type Row } from './db';
import type { SessionUser } from './auth';
import { ENTITIES, type Entity, type Field } from './entities';
import { codeRule } from './structureCodes';
import { activeFields, type AdditionalField } from './fields';
import { fieldRules, hiddenFields } from './fieldRules';
import { createRecord, updateRecord, deleteRecord } from './setupRecords';
import { toISODate } from './bulkPeople';
import { todayISO } from './util';

/*
 * Excel for setup records (jobs, grades, departments, positions, branches …):
 * download a template – empty, or filled with the current records – then upload it with an Action
 * per row: Create, Update or Delete (empty = no change). Rows run in file order inside one
 * transaction with a savepoint each, so a row may use a record created on an earlier row, and a
 * failing row does not stop the others. The upload is checked first (all rolled back), then imported.
 * Update: an empty cell keeps the current value; a single "-" clears it.
 */

type Col = { key: string; header: string; field?: Field; extra?: AdditionalField; required?: boolean; note: string };

const fixedSql = (tx: Tx | typeof sql, e: Entity, alias: string) =>
  Object.entries(e.fixed ?? {}).reduce((acc, [k, v]) => tx`${acc} and ${tx(alias)}.${tx(k)} = ${v}`, tx``);

export async function setupColumns(enterpriseId: string, e: Entity): Promise<Col[]> {
  const page = `setup:${e.key}`;
  const req = await fieldRules(enterpriseId, page);
  const hidden = new Set((await hiddenFields(enterpriseId, page)).map((x) => x.name));
  const auto = (await codeRule(enterpriseId, e.key))?.method_code === 'AUTO';
  const how = (f: Field) => ({ lookup: 'a value from the list (name or code)', multilookup: 'values from the list, comma separated', ref: `the code (or name) of the ${f.label.toLowerCase()}`,
    yesno: 'Y or N', number: 'a number', time: 'a time, e.g. 06:30', color: 'a colour, e.g. #1d4ed8', text: 'text', textarea: 'text' } as Record<string, string>)[f.type] ?? 'text';
  return [
    { key: 'action', header: 'Action', note: 'Create, Update or Delete – leave empty for rows that should not change', required: true },
    { key: 'code', header: 'Code', note: auto ? 'Update / Delete: the record’s code. Create: leave empty – the code is generated (Code Generation).' : 'the record’s code (Create: the new code)', required: true },
    { key: 'name', header: 'Name', note: 'required for Create', required: true },
    { key: 'description', header: 'Description', note: 'text' },
    ...e.fields.filter((f) => !hidden.has(f.name)).map((f) => ({ key: f.name, header: f.label, field: f, required: !!f.required || req[f.name] === 'Y',
      note: `${how(f)}${f.showWhen ? ` – only when ${f.showWhen.field} is ${f.showWhen.values.join(' / ')}` : ''}${f.lockOnUpdate ? ' – cannot be changed after Create' : ''}${f.help ? ` – ${f.help}` : ''}` })),
    { key: 'effective_date', header: 'Effective Date', note: 'Create: the start date. Update: the change applies from this date. Empty = today.' },
    ...(await activeFields(enterpriseId, page)).map((x) => ({ key: `af_${x.field_code}`, header: x.label, extra: x, required: x.required_flag === 'Y', note: `additional field${x.help_text ? ` – ${x.help_text}` : ''}` })),
  ];
}

/** The latest version of every record (the one effective today when there is one). */
async function currentRecords(enterpriseId: string, e: Entity) {
  const today = todayISO();
  return sql`select distinct on (b.id) b.id, b.code, f.* from ${sql(e.table)} b join ${sql(e.table + '_f')} f on f.id = b.id
    where b.enterprise_id = ${enterpriseId} ${fixedSql(sql, e, 'f')}
    order by b.id, (${today}::date between f.effective_start_date and f.effective_end_date) desc, f.effective_start_date desc`;
}

const lookupMeanings = async (types: string[]) => {
  const rows = types.length ? await sql`select lookup_type, lookup_code, meaning from lookup_value where lookup_type in ${sql(types)}` : [];
  return new Map(rows.map((r) => [`${r.lookup_type}|${r.lookup_code}`, r.meaning as string]));
};

/** The workbook: empty, or with the current records (Action empty – fill it in where something should change). */
export async function buildSetupWorkbook(enterpriseId: string, e: Entity, withData: boolean) {
  const cols = await setupColumns(enterpriseId, e);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(e.plural.slice(0, 31).replace(/[\\/?*[\]:]/g, '-'), { views: [{ state: 'frozen', ySplit: 1, xSplit: 3 }] });
  const lists = wb.addWorksheet('Lists');
  const readme = wb.addWorksheet('Read me');
  ws.columns = cols.map((c) => ({ header: `${c.header}${c.required ? ' *' : ''}`, key: c.key, width: Math.max(12, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i === 1 ? 'FF0369A1' : cols[i - 1].required ? 'FFB45309' : 'FF334155' } }; });
  // drop-down lists
  const today = todayISO();
  let li = 0;
  const letter = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const addList = (header: string, vals: string[], colIndex: number) => {
    if (!vals.length) return;
    const L = letter(li++);
    lists.getCell(`${L}1`).value = header; lists.getCell(`${L}1`).font = { bold: true };
    vals.forEach((v, k) => { lists.getCell(`${L}${k + 2}`).value = v; });
    lists.getColumn(L).width = Math.max(14, header.length + 4);
    for (let r = 2; r <= 1001; r++) ws.getCell(r, colIndex).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$${L}$2:$${L}$${vals.length + 1}`], showErrorMessage: false };
  };
  for (const [i, c] of cols.entries()) {
    const f = c.field;
    if (c.key === 'action') addList('Action', ['Create', 'Update', 'Delete'], i + 1);
    else if (f?.type === 'lookup' && f.lookup) addList(f.label, (await sql`select meaning from lookup_value where lookup_type = ${f.lookup} and enabled_flag = 'Y' order by display_seq, meaning`).map((r) => r.meaning as string), i + 1);
    else if (f?.type === 'yesno') addList(f.label, ['Y', 'N'], i + 1);
    else if (f?.type === 'ref' && f.ref) {
      const r = ENTITIES[f.ref];
      addList(f.label, (await sql`select distinct b.code from ${sql(r.table)} b join ${sql(r.table + '_f')} x on x.id = b.id and ${today}::date between x.effective_start_date and x.effective_end_date
        where b.enterprise_id = ${enterpriseId} ${fixedSql(sql, r, 'x')} order by b.code`).map((x) => x.code as string), i + 1);
    } else if (c.extra?.data_type === 'LOOKUP' && c.extra.lookup_type) addList(c.header, (await sql`select meaning from lookup_value where lookup_type = ${c.extra.lookup_type} and enabled_flag = 'Y' order by display_seq, meaning`).map((r) => r.meaning as string), i + 1);
    else if (c.extra?.data_type === 'YESNO') addList(c.header, ['Y', 'N'], i + 1);
    if (c.key === 'effective_date' || c.extra?.data_type === 'DATE') ws.getColumn(i + 1).numFmt = 'dd-mmm-yyyy';
  }
  if (withData) {
    const recs = await currentRecords(enterpriseId, e);
    const types = [...new Set([...e.fields.filter((f) => f.lookup).map((f) => f.lookup!), ...cols.filter((c) => c.extra?.lookup_type).map((c) => c.extra!.lookup_type!)])];
    const meanings = await lookupMeanings(types);
    const refCodes: Record<string, Map<string, string>> = {};
    for (const f of e.fields.filter((x) => x.type === 'ref' && x.ref)) {
      const r = ENTITIES[f.ref!];
      refCodes[f.name] = new Map((await sql`select id, code from ${sql(r.table)} where enterprise_id = ${enterpriseId}`).map((x) => [String(x.id), x.code as string]));
    }
    for (const r of recs) {
      const row: Record<string, unknown> = { code: r.code, name: r.name, description: r.description ?? null };
      for (const c of cols) {
        const f = c.field;
        if (f) {
          const v = r[f.name];
          if (v === null || v === undefined || v === '') continue;
          row[c.key] = f.type === 'lookup' ? meanings.get(`${f.lookup}|${v}`) ?? v : f.type === 'multilookup' ? String(v).split(',').map((x) => meanings.get(`${f.lookup}|${x}`) ?? x).join(', ')
            : f.type === 'ref' ? refCodes[f.name]?.get(String(v)) ?? String(v) : f.type === 'time' ? String(v).slice(0, 5) : f.type === 'number' ? Number(v) : v;
        } else if (c.extra) {
          const v = r.attributes?.[c.extra.field_code];
          if (v !== null && v !== undefined && v !== '') row[c.key] = c.extra.data_type === 'LOOKUP' ? meanings.get(`${c.extra.lookup_type}|${v}`) ?? v : v;
        }
      }
      ws.addRow(row);
    }
  }
  readme.columns = [{ header: 'Column', key: 'h', width: 26 }, { header: 'Mandatory', key: 'r', width: 11 }, { header: 'What to enter', key: 'n', width: 90 }];
  readme.getRow(1).font = { bold: true };
  for (const c of cols) readme.addRow({ h: c.header, r: c.required ? 'Yes' : '', n: c.note });
  readme.addRow({});
  for (const line of [
    'Action: Create adds a record, Update changes one (from the Effective Date), Delete removes one that nothing uses (otherwise end-date it on its page). Rows with no Action are left as they are.',
    'Update: an empty cell keeps the current value; put a single - (dash) to clear a value.',
    'Rows run from top to bottom, so a row may use a record created on an earlier row (e.g. a department, then a position in it).',
    'Upload: every row is checked first (nothing is saved); then import the rows that passed.',
  ]) readme.addRow({ h: 'How it works', n: line });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ------------------------------------------------------------------ upload
const norm = (s: unknown) => String(s ?? '').replace(/\*/g, '').trim().toLowerCase();
const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') { const o = v as any; if ('result' in o) return text(o.result); if ('text' in o) return String(o.text); if ('richText' in o) return o.richText.map((x: any) => x.text).join(''); }
  return String(v).trim();
};

export type SetupRow = { row: number; action: string; code: string; name: string; values: Record<string, string> };
export type SetupOutcome = { row: number; action: string; code: string; name: string; ok: boolean; message: string; id?: string };

export async function readSetupUpload(enterpriseId: string, e: Entity, data: Buffer): Promise<SetupRow[]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('The file could not be read – upload the Excel (.xlsx) template.'); }
  const ws = wb.worksheets.find((w) => !['lists', 'read me'].includes(w.name.toLowerCase()));
  if (!ws) throw new Error('The workbook has no sheet with data.');
  const cols = await setupColumns(enterpriseId, e);
  const byHeader = new Map<string, string>();
  for (const c of cols) { byHeader.set(norm(c.header), c.key); byHeader.set(norm(c.key), c.key); }
  for (const f of e.fields) { byHeader.set(norm(f.label), f.name); byHeader.set(norm(f.name), f.name); } // hidden fields still accepted
  const head: (string | null)[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { head[i] = byHeader.get(norm(text(cell.value))) ?? null; });
  if (!head.includes('action') || !head.includes('code')) throw new Error('The first row must hold the column names of the template (Action, Code, Name, …). Download the template and fill it in.');
  const rows: SetupRow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values: Record<string, string> = {};
    r.eachCell({ includeEmpty: false }, (cell, i) => { const k = head[i]; if (k) values[k] = text(cell.value); });
    const action = (values.action ?? '').trim().toUpperCase();
    if (!action) return; // no change wanted on this row
    rows.push({ row: n, action, code: (values.code ?? '').trim(), name: (values.name ?? '').trim(), values });
  });
  if (!rows.length) throw new Error('No row has an Action (Create, Update or Delete).');
  if (rows.length > 2000) throw new Error(`The sheet has ${rows.length} rows with an Action – upload at most 2,000 at a time.`);
  return rows;
}

/** The record with this code (in the transaction, so records created on earlier rows are found). */
async function findByCode(tx: Tx, enterpriseId: string, e: Entity, code: string) {
  const [r] = await tx`select b.id from ${tx(e.table)} b where b.enterprise_id = ${enterpriseId} and upper(b.code) = upper(${code})
    and exists (select 1 from ${tx(e.table + '_f')} f where f.id = b.id ${fixedSql(tx, e, 'f')})`;
  return r ? String(r.id) : null;
}

/** The form a row stands for (as on the setup page); `cur` = the current version for an Update. */
async function rowForm(tx: Tx, enterpriseId: string, e: Entity, r: SetupRow, date: string, cur: Row | null) {
  const fd = new FormData();
  const v = r.values;
  const give = (k: string, val: string | null | undefined) => { if (val !== null && val !== undefined && val !== '') fd.append(k, val); };
  const pick = (k: string) => { const x = (v[k] ?? '').trim(); return x === '-' ? '' : x || null; }; // null = not given
  give('code', r.code);
  give('name', pick('name') ?? cur?.name);
  give('description', pick('description') ?? cur?.description);
  for (const f of e.fields) {
    const given = pick(f.name);
    if (given === null) {
      const old = cur?.[f.name];
      if (old === null || old === undefined) continue;
      if (f.type === 'multilookup') String(old).split(',').filter(Boolean).forEach((x) => fd.append(f.name, x));
      else give(f.name, f.type === 'time' ? String(old).slice(0, 5) : String(old));
      continue;
    }
    if (given === '') continue; // cleared
    switch (f.type) {
      case 'lookup': case 'multilookup': {
        for (const one of f.type === 'multilookup' ? given.split(',').map((x) => x.trim()).filter(Boolean) : [given]) {
          const [l] = await tx`select lookup_code from lookup_value where lookup_type = ${f.lookup!} and (upper(lookup_code) = upper(${one}) or upper(meaning) = upper(${one})) limit 1`;
          if (!l) throw new Error(`${f.label} "${one}" is not in the list`);
          fd.append(f.name, l.lookup_code);
        }
        break;
      }
      case 'ref': {
        const re = ENTITIES[f.ref!];
        const rows = await tx`select distinct b.id from ${tx(re.table)} b join ${tx(re.table + '_f')} x on x.id = b.id and ${date}::date between x.effective_start_date and x.effective_end_date
          where b.enterprise_id = ${enterpriseId} and (upper(b.code) = upper(${given}) or upper(x.name) = upper(${given})) ${fixedSql(tx, re, 'x')} limit 2`;
        if (!rows.length) throw new Error(`${f.label} "${given}" was not found on ${date}`);
        if (rows.length > 1) throw new Error(`${f.label} "${given}" matches more than one – use the code`);
        fd.append(f.name, String(rows[0].id));
        break;
      }
      case 'yesno': fd.append(f.name, /^(y|yes|1|true)$/i.test(given) ? 'Y' : 'N'); break;
      case 'number': if (Number.isNaN(Number(given))) throw new Error(`${f.label} "${given}" is not a number`); fd.append(f.name, given); break;
      default: fd.append(f.name, given);
    }
  }
  // additional fields: an empty cell keeps the saved value
  for (const x of await activeFields(enterpriseId, `setup:${e.key}`)) {
    const given = pick(`af_${x.field_code}`);
    let val = given === null ? (cur?.attributes?.[x.field_code] ?? null) : given;
    if (val !== null && val !== '' && x.data_type === 'LOOKUP' && given !== null) {
      const [l] = await tx`select lookup_code from lookup_value where lookup_type = ${x.lookup_type} and (upper(lookup_code) = upper(${given}) or upper(meaning) = upper(${given})) limit 1`;
      val = l ? l.lookup_code : given;
    }
    if (val !== null && val !== '' && x.data_type === 'DATE') val = toISODate(String(val)) ?? String(val);
    if (val !== null && val !== '') fd.append(`af_${x.field_code}`, String(val));
  }
  return fd;
}

/** Check (dry run: everything rolled back) or import the rows, in file order. */
export async function runSetupRows(u: SessionUser, e: Entity, rows: SetupRow[], dryRun: boolean): Promise<SetupOutcome[]> {
  class DryRun extends Error {}
  const out: SetupOutcome[] = [];
  try {
    await sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Tx;
      for (const r of rows) {
        const o: SetupOutcome = { row: r.row, action: r.action, code: r.code, name: r.name, ok: false, message: '' };
        try {
          await (tx0 as any).savepoint(async (sp: Tx) => {
            const dateRaw = r.values.effective_date ?? '';
            const date = dateRaw ? toISODate(dateRaw) : todayISO();
            if (!date) throw new Error(`Effective Date "${dateRaw}" is not a date`);
            if (r.action === 'CREATE') {
              if (r.code && (await findByCode(sp, u.enterpriseId, e, r.code))) throw new Error(`The code ${r.code} already exists – use Update`);
              const fd = await rowForm(sp, u.enterpriseId, e, r, date, null);
              const c = await createRecord(sp, u, e, fd, date);
              o.id = c.id; o.code = c.code; o.message = `Created${r.code ? '' : ` with code ${c.code}`} from ${date}`;
            } else if (r.action === 'UPDATE') {
              if (!r.code) throw new Error('Code is required to update');
              const id = await findByCode(sp, u.enterpriseId, e, r.code);
              if (!id) throw new Error(`No ${e.label.toLowerCase()} with code ${r.code}`);
              const [cur] = await sp`select * from ${sp(e.table + '_f')} where id = ${id} order by (${date}::date between effective_start_date and effective_end_date) desc, effective_start_date desc limit 1`;
              const fd = await rowForm(sp, u.enterpriseId, e, r, date, cur);
              await updateRecord(sp, u, e, id, fd, date, 'UPDATE');
              o.id = id; o.message = `Updated from ${date}`;
            } else if (r.action === 'DELETE') {
              if (!r.code) throw new Error('Code is required to delete');
              const id = await findByCode(sp, u.enterpriseId, e, r.code);
              if (!id) throw new Error(`No ${e.label.toLowerCase()} with code ${r.code}`);
              await deleteRecord(sp, u, e, id);
              o.message = 'Deleted';
            } else throw new Error(`Action "${r.action}" – use Create, Update or Delete`);
          });
          o.ok = true;
        } catch (err) {
          o.message = (err as Error).message;
        }
        out.push(o);
      }
      if (dryRun) throw new DryRun();
      void tx;
    });
  } catch (err) {
    if (!(err instanceof DryRun)) throw err;
  }
  return out;
}

export async function setupReport(e: Entity, checked: SetupOutcome[], results: SetupOutcome[] | null) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(results ? 'Results' : 'Check');
  ws.columns = [{ header: 'Row', key: 'row', width: 6 }, { header: 'Action', key: 'action', width: 10 }, { header: 'Code', key: 'code', width: 16 }, { header: 'Name', key: 'name', width: 30 },
    { header: 'Status', key: 's', width: 10 }, { header: 'Message', key: 'message', width: 90 }];
  for (const r of results ?? checked) ws.addRow({ ...r, s: r.ok ? (results ? 'Done' : 'Ready') : results ? 'Failed' : 'Problem' });
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
