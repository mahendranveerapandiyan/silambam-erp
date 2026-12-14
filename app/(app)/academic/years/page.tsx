import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { EditableForm, EditScope } from '@/components/EditMode';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { lookupOptions } from '@/lib/lookups';
import { fmtDate } from '@/lib/util';
import { PageHeader, Flash, Back, Select, Badge, type SP } from '@/components/ui';
import { saveAcademicYear } from '../actions';

export default async function Years({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_ACADEMIC_YEAR_PRV');
  const write = can(u, 'CD_ACADEMIC_YEAR_PRV', 'WRITE');
  const asOf = await getAsOf();
  const years = await sql`select y.*, (select count(*) from fee_structure f where f.academic_year_id = y.id)::int fees, (select count(*) from exam e where e.academic_year_id = y.id)::int exams
    from academic_year y where enterprise_id = ${u.enterpriseId} order by start_date desc`;
  const statuses = await lookupOptions('ACADEMIC_YEAR_STATUS', asOf);
  const cols = 'grid grid-cols-[8rem_1fr_9rem_9rem_9rem_11rem_auto] gap-2 items-center';
  const Row = ({ y }: { y?: any }) => (
    <form action={saveAcademicYear.bind(null, y?.id ?? null)} className={`${cols} border-b border-black/5 py-1.5 ${y ? '' : 'rounded bg-green-50 px-1'}`}>
      <Back to="/academic/years" />
      {y ? <input value={y.code} disabled title="Code cannot be changed" className="input" /> : <input name="code" placeholder="AY2026" className="input uppercase" required />}
      <input name="name" defaultValue={y?.name} placeholder="Academic Year 2026-27" className="input" required />
      <input type="date" name="start_date" defaultValue={y?.start_date} min="1990-01-01" max="2100-12-31" className="input" required />
      <input type="date" name="end_date" defaultValue={y?.end_date} min="1990-01-01" max="2100-12-31" className={`input ${bad(y) ? 'border-red-500 bg-red-50' : ''}`} required />
      <Select name="status_code" options={statuses} value={y?.status_code ?? 'OPEN'} empty={false} />
      <span className="text-xs text-gray-500">{y && <>{fmtDate(y.start_date)} – {fmtDate(y.end_date)}<br />{y.fees} fees · {y.exams} exams</>}</span>
      {write ? <button className={`btn btn-sm ${y ? '' : 'btn-primary'}`}>{y ? 'Save' : 'Add'}</button> : <span />}
    </form>
  );
  // a date such as 31-05-20207 (typing slip) – the year is not used until it is corrected
  const bad = (y?: any) => !!y && (String(y.start_date).length !== 10 || String(y.end_date).length !== 10 || y.end_date <= y.start_date);
  const cur = years.find((y) => !bad(y) && asOf >= y.start_date && asOf <= y.end_date);
  const sy = Number(asOf.slice(5, 7)) >= 6 ? Number(asOf.slice(0, 4)) : Number(asOf.slice(0, 4)) - 1; // a June–May year, for the example
  return (
    <div className="max-w-6xl">
      <PageHeader title="Academic Years" subtitle={<>Defined at enterprise level; years cannot overlap; the code is locked once created. Current year on {fmtDate(asOf)}: {cur ? <Badge color="green">{cur.name}</Badge> : <Badge color="red">none</Badge>}</>} />
      <Flash sp={await searchParams} />
      {!cur && (
        <div className="card mb-4 border-amber-300 bg-amber-50 text-sm" data-no-current-year>
          <b>No academic year contains {fmtDate(asOf)}.</b> Students, fees, attendance and the dashboard use the year whose start and end dates contain the day they show.{' '}
          {years.filter(bad).length > 0 && <><b className="text-red-700">Check the dates of {years.filter(bad).map((y) => `${y.name} (${y.start_date} to ${y.end_date})`).join(', ')} – a year has too many digits or the end is before the start.</b>{' '}</>}{years.length ? <>The years saved are: {years.filter((y) => !bad(y)).map((y) => `${y.name} (${fmtDate(y.start_date)} to ${fmtDate(y.end_date)} – ${asOf < y.start_date ? 'starts later' : 'already ended'})`).join('; ')}. Correct the dates so one of them covers {fmtDate(asOf)}, or add the current year.</>
            : <>No academic year has been added yet – add one below (e.g. 01-Jun-{sy} to 31-May-{sy + 1}).</>}
        </div>
      )}
      <EditScope canEdit={write} label="Edit">
      <div className="card overflow-x-auto">
        <div className="min-w-[900px]">
          <div className={`${cols} border-b pb-1 text-xs font-semibold uppercase text-gray-600`}><div>Code</div><div>Name</div><div>Start</div><div>End</div><div>Status</div><div>Usage</div><div /></div>
          {years.map((y) => <Row key={y.id} y={y} />)}
          {write && <Row />}
        </div>
      </div>
      </EditScope>
      <p className="muted mt-3">Fee structures and exams are defined per academic year. Use <b>Fees › Fee Structures › Copy</b> to carry fees into a new year.</p>
    </div>
  );
}
