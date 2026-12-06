'use client';
import { useState } from 'react';

type Opt = { value: string; label: string };
type Doc = { id: string; ref_table: string; ref_id: string; doc_kind: string; file_name: string | null };
type Row = Record<string, any>;

const L = ({ t, children, className = '' }: { t: string; children: React.ReactNode; className?: string }) => <label className={`block ${className}`}><span className="label">{t}</span>{children}</label>;

/** Existing document link with a "remove" tick, or nothing. */
function DocLink({ docs, table, id, kind }: { docs: Doc[]; table: string; id?: string | null; kind: string }) {
  const d = id ? docs.find((x) => x.ref_table === table && String(x.ref_id) === String(id) && x.doc_kind === kind) : null;
  if (!d) return null;
  return <span className="mt-0.5 flex items-center gap-2 text-xs"><a className="link" href={`/api/person-document/${d.id}`} target="_blank">📎 {d.file_name ?? 'document'}</a>
    <label className="flex items-center gap-1 text-red-700"><input type="checkbox" name="doc_del" value={d.id} /> remove</label></span>;
}

const years = (from: string, to: string) => {
  if (!from || !to || to < from) return 0;
  // the to date is a worked day: count up to the day after it
  const a = new Date(`${from}T00:00:00Z`), b = new Date(`${to}T00:00:00Z`); b.setUTCDate(b.getUTCDate() + 1);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  return Math.max(m, 0);
};
const ym = (m: number) => `${Math.floor(m / 12)} yr${Math.floor(m / 12) === 1 ? '' : 's'}${m % 12 ? ` ${m % 12} mo${m % 12 === 1 ? '' : 's'}` : ''}`;

/** One school: name, address, medium, board, standard, marks with the percentage worked out, TC number and TC. */
function SchoolRow({ row, mediums, boards, docs, onRemove, n }: { row: Row; mediums: Opt[]; boards: Opt[]; docs: Doc[]; onRemove: () => void; n: number }) {
  const [total, setTotal] = useState<string>(row?.total_marks != null ? String(Number(row.total_marks)) : '');
  const [got, setGot] = useState<string>(row?.obtained_marks != null ? String(Number(row.obtained_marks)) : '');
  const pct = Number(total) > 0 && got !== '' ? Math.round((Number(got) / Number(total)) * 10000) / 100 : null;
  return (
    <div className="grid gap-3 rounded-md border border-slate-200 p-2 sm:grid-cols-4" data-school-row>
      <input type="hidden" name="sc_id" value={row?.id ?? ''} />
      <L t="School Name" className="sm:col-span-2"><input name="sc_name" defaultValue={row?.school_name ?? ''} className="input" aria-label={`School ${n} name`} /></L>
      <L t="Standard"><input name="sc_standard" defaultValue={row?.standard ?? ''} className="input" placeholder="e.g. 8th" /></L>
      <div className="flex items-end gap-2"><L t="Medium" className="flex-1"><select name="sc_medium" defaultValue={row?.medium_code ?? ''} className="input"><option value="">—</option>{mediums.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
        <button type="button" className="btn btn-sm mb-0.5" aria-label="Remove school" onClick={onRemove}>✕</button></div>
      <L t="Address" className="sm:col-span-2"><input name="sc_address" defaultValue={row?.address ?? ''} className="input" /></L>
      <L t="Education Board"><select name="sc_board" defaultValue={row?.board_code ?? ''} className="input"><option value="">—</option>{boards.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
      <L t="TC Number"><input name="sc_tc" defaultValue={row?.tc_number ?? ''} className="input" /></L>
      <L t="Total Marks"><input name="sc_total" type="number" min={1} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} className="input" /></L>
      <L t="Obtained Marks"><input name="sc_obtained" type="number" min={0} step="0.01" max={total || undefined} value={got} onChange={(e) => setGot(e.target.value)} className="input" /></L>
      <L t="Obtained %"><input value={pct === null ? '' : `${pct}%`} readOnly className="input bg-slate-50 font-semibold" aria-label={`School ${n} percent`} data-percent /></L>
      <L t="Attachment (TC / mark sheet)"><input type="file" name="sc_file" accept="image/*,application/pdf" className="input" /><DocLink docs={docs} table="person_school" id={row?.id} kind="TC" /></L>
    </div>
  );
}

/** A student's schools – as many as needed (e.g. earlier and current school). */
export function SchoolRows({ rows = [], mediums, boards, docs = [], startWithOne = false }: { rows?: Row[]; mediums: Opt[]; boards: Opt[]; docs?: Doc[]; startWithOne?: boolean }) {
  const [list, setList] = useState<Row[]>(rows.length ? rows.map((r) => ({ ...r, k: String(r.id) })) : startWithOne ? [{ k: 'n0', id: '' }] : []);
  return (
    <div className="space-y-2" data-school>
      {list.map((r, i) => <SchoolRow key={r.k} row={r} n={i + 1} mediums={mediums} boards={boards} docs={docs} onRemove={() => setList(list.filter((x) => x.k !== r.k))} />)}
      <button type="button" className="btn btn-sm" onClick={() => setList([...list, { k: `n${Date.now()}`, id: '' }])}>+ Add school</button>
    </div>
  );
}

/** Previous work experience rows with years per row and in total. */
export function ExperienceRows({ rows = [], docs = [] }: { rows?: Row[]; docs?: Doc[] }) {
  const [list, setList] = useState<Row[]>(rows.map((r) => ({ ...r, k: String(r.id) })));
  const set = (k: string, p: Row) => setList(list.map((r) => (r.k === k ? { ...r, ...p } : r)));
  const total = list.reduce((t, r) => t + years(r.from_date ?? '', r.to_date ?? ''), 0);
  return (
    <div data-experience>
      <div className="space-y-2">{list.map((r, i) => (
        <div key={r.k} className="rounded-md border border-slate-200 p-2" data-exp-row>
          <input type="hidden" name="ex_id" value={r.id ?? ''} />
          <div className="grid gap-2 sm:grid-cols-6">
            <L t="Company Name *" className="sm:col-span-2"><input name="ex_company" defaultValue={r.company_name ?? ''} required className="input" aria-label={`Company ${i + 1}`} /></L>
            <L t="Designation"><input name="ex_designation" defaultValue={r.designation ?? ''} className="input" /></L>
            <L t="From *"><input type="date" name="ex_from" value={r.from_date ?? ''} required onChange={(e) => set(r.k, { from_date: e.target.value })} className="input" /></L>
            <L t="To *"><input type="date" name="ex_to" value={r.to_date ?? ''} min={r.from_date || undefined} required onChange={(e) => set(r.k, { to_date: e.target.value })} className="input" /></L>
            <div className="flex items-end justify-between gap-2"><span className="text-sm" data-exp-years><span className="label">Experience</span>{ym(years(r.from_date ?? '', r.to_date ?? ''))}</span>
              <button type="button" className="btn btn-sm" aria-label="Remove experience" onClick={() => setList(list.filter((x) => x.k !== r.k))}>✕</button></div>
            <L t="Address" className="sm:col-span-2"><input name="ex_address" defaultValue={r.address ?? ''} className="input" /></L>
            <L t="Experience Letter" className="sm:col-span-2"><input type="file" name="ex_exp_file" accept="image/*,application/pdf" className="input" /><DocLink docs={docs} table="person_experience" id={r.id} kind="EXPERIENCE_LETTER" /></L>
            <L t="Offer Letter" className="sm:col-span-2"><input type="file" name="ex_offer_file" accept="image/*,application/pdf" className="input" /><DocLink docs={docs} table="person_experience" id={r.id} kind="OFFER_LETTER" /></L>
          </div>
        </div>))}</div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn btn-sm" onClick={() => setList([...list, { k: `n${Date.now()}`, id: '' }])}>+ Add work experience</button>
        <span className="text-sm">Total experience: <b data-exp-total>{ym(total)}</b></span>
      </div>
    </div>
  );
}

/** Education from school to college: level, course, school / college, board / university, year, % or grade, certificate. */
export function EducationRows({ rows = [], levels, docs = [] }: { rows?: Row[]; levels: Opt[]; docs?: Doc[] }) {
  const [list, setList] = useState<Row[]>(rows.map((r) => ({ ...r, k: String(r.id) })));
  return (
    <div data-education>
      <div className="space-y-2">{list.map((r, i) => (
        <div key={r.k} className="grid gap-2 rounded-md border border-slate-200 p-2 sm:grid-cols-12" data-edu-row>
          <input type="hidden" name="ed_id" value={r.id ?? ''} />
          <L t="Level *" className="sm:col-span-2"><select name="ed_level" defaultValue={r.level_code ?? ''} required className="input" aria-label={`Education ${i + 1} level`}><option value="">—</option>{levels.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
          <L t="Course / Subject" className="sm:col-span-2"><input name="ed_course" defaultValue={r.course ?? ''} className="input" placeholder="e.g. B.Sc Physics" /></L>
          <L t="School / College *" className="sm:col-span-3"><input name="ed_institution" defaultValue={r.institution ?? ''} required className="input" /></L>
          <L t="Board / University" className="sm:col-span-2"><input name="ed_board" defaultValue={r.board_university ?? ''} className="input" /></L>
          <L t="Year" className="sm:col-span-1"><input name="ed_year" type="number" min={1950} max={2100} defaultValue={r.year_of_passing ?? ''} className="input" /></L>
          <L t="% / Grade" className="sm:col-span-1"><input name="ed_score" defaultValue={r.score ?? ''} className="input" /></L>
          <div className="flex items-end sm:col-span-1"><button type="button" className="btn btn-sm" aria-label="Remove education" onClick={() => setList(list.filter((x) => x.k !== r.k))}>✕</button></div>
          <L t="Certificate" className="sm:col-span-6"><input type="file" name="ed_file" accept="image/*,application/pdf" className="input" /><DocLink docs={docs} table="person_education" id={r.id} kind="CERTIFICATE" /></L>
        </div>))}</div>
      <button type="button" className="btn btn-sm mt-2" onClick={() => setList([...list, { k: `n${Date.now()}`, id: '' }])}>+ Add education</button>
    </div>
  );
}
