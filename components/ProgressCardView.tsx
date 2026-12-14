import type { CardData } from '@/lib/progress';

/** One progress card (printable): student details, then each section of the template in order. */
export function ProgressCardView({ title, school, logo, data }: { title: string; school?: string | null; logo?: string | null; data: CardData }) {
  const s = data.student;
  return (
    <article className="card mb-4 break-inside-avoid print:mb-0 print:break-after-page print:shadow-none" data-progress-card>
      <header className="mb-3 flex items-center gap-3 border-b border-slate-200 pb-3">
        {logo && <img src={logo} alt="" className="h-14 w-auto object-contain" />}
        <div className="flex-1"><div className="text-xs uppercase tracking-wide text-slate-500">{school}</div><h2 className="text-lg font-bold">{title}</h2><div className="text-xs text-slate-500">{s.academic_year} · {s.period}</div></div>
      </header>
      <div className="mb-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
        <div><span className="text-slate-500">Name:</span> <b>{s.name}</b></div>
        <div><span className="text-slate-500">Student No.:</span> {s.number}</div>
        <div><span className="text-slate-500">Class:</span> {s.class}{s.section ? ` › ${s.section}` : ''}</div>
        <div><span className="text-slate-500">Grade:</span> {s.grade || '—'}</div>
        <div><span className="text-slate-500">Date of Birth:</span> {s.dob || '—'}</div>
        <div><span className="text-slate-500">Class Incharge:</span> {s.incharges || '—'}</div>
      </div>
      {data.sections.map((sec) => (
        <section key={sec.id} className="mb-4" data-card-section={sec.type}>
          <h3 className="mb-1 border-b border-slate-200 pb-1 text-sm font-semibold uppercase tracking-wide text-slate-600">{sec.title}</h3>
          {sec.type === 'EXAM_RESULTS' && <ExamResults data={sec.data} />}
          {sec.type === 'ATTENDANCE' && (
            <div className="text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-1"><span>Days marked: <b>{sec.data.days}</b></span><span>Present: <b>{sec.data.present}</b></span>{sec.data.half > 0 && <span>Half days: <b>{sec.data.half}</b></span>}<span>Absent: <b>{sec.data.absent}</b></span>{sec.data.other > 0 && <span>Leave / other: <b>{sec.data.other}</b></span>}<span>Attendance: <b>{sec.data.pct ?? '—'}{sec.data.pct !== null && '%'}</b></span></div>
              {sec.data.monthly?.length > 0 && <table className="tbl mt-2 text-xs"><thead><tr><th>Month</th>{sec.data.monthly.map((m: any) => <th key={m.month} className="text-right">{m.month}</th>)}</tr></thead>
                <tbody><tr><td>%</td>{sec.data.monthly.map((m: any) => <td key={m.month} className="text-right">{m.pct ?? '—'}</td>)}</tr></tbody></table>}
            </div>
          )}
          {sec.type === 'REMARKS' && <div className="min-h-10 whitespace-pre-line rounded bg-slate-50 p-2 text-sm">{sec.data.text || <span className="text-slate-400">—</span>}{sec.data.by && <div className="mt-1 text-right text-xs text-slate-500">— {sec.data.by}</div>}</div>}
          {sec.type === 'TEXT' && <div className="whitespace-pre-line text-sm">{sec.data.text}</div>}
        </section>
      ))}
    </article>
  );
}

function ExamResults({ data }: { data: any }) {
  const exams = (data.exams ?? []) as any[];
  if (!exams.length) return <p className="text-sm text-slate-500">No exams chosen for this card.</p>;
  const show = data.show ?? {};
  const done = exams.filter((e) => e.published);
  const subjects = [...new Set(done.flatMap((e) => (e.subjects ?? []).map((x: any) => x.subject as string)))];
  return (
    <div className="overflow-x-auto">
      <table className="tbl text-sm">
        <thead><tr><th>Subject</th>{exams.map((e, i) => <th key={i} className="text-right">{e.exam}<div className="font-normal normal-case text-slate-500">{e.date}</div></th>)}</tr></thead>
        <tbody>
          {show.marks && subjects.map((sub) => (
            <tr key={sub}><td>{sub}</td>{exams.map((e, i) => { const x = (e.subjects ?? []).find((y: any) => y.subject === sub);
              return <td key={i} className={`text-right tabular-nums ${x?.pass === 'N' ? 'font-semibold text-red-700' : ''}`}>{x ? <>{x.marks ?? '—'}{x.max ? <span className="text-xs text-slate-400"> / {x.max}</span> : null}</> : ''}</td>; })}</tr>))}
          {show.total && <tr className="font-semibold"><td>Total</td>{exams.map((e, i) => <td key={i} className="text-right">{e.published ? e.total ?? '—' : ''}</td>)}</tr>}
          {show.pct && <tr className="font-semibold"><td>%</td>{exams.map((e, i) => <td key={i} className="text-right">{e.published ? e.pct ?? '—' : ''}</td>)}</tr>}
          {show.rating && exams.some((e) => e.rating) && <tr><td>Rating</td>{exams.map((e, i) => <td key={i} className="text-right">{e.rating ?? ''}</td>)}</tr>}
          {show.result && <tr><td>Result</td>{exams.map((e, i) => <td key={i} className="text-right">{!e.sat ? 'Did not sit' : !e.published ? 'Not published yet' : e.result}</td>)}</tr>}
        </tbody>
      </table>
    </div>
  );
}
