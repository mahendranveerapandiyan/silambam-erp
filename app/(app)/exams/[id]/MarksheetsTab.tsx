import Link from 'next/link';
import type { SessionUser } from '@/lib/auth';
import type { Row } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { printableCandidates, templatesFor, managesTemplates } from '@/lib/marksheets';
import { Back, Badge, Empty } from '@/components/ui';
import { CheckAll } from '@/components/client';
import { printMarksheets } from '../marksheetActions';

/** Exam › Marksheets: pick a template and the students, then print numbered marksheets. */
export async function MarksheetsTab({ u, exam, back }: { u: SessionUser; exam: Row; back: string }) {
  const id = String(exam.id);
  const [cands, templates] = await Promise.all([printableCandidates(u, exam, true), templatesFor(u.enterpriseId)]);
  const ready = cands.filter((c) => c.published_flag === 'Y');
  const pending = cands.length - ready.length;
  const chosen = String(exam.marksheet_template_id ?? templates[0]?.id ?? '');
  const sigOn = templates.some((t) => t.has_sig);
  if (!templates.length) return (
    <div className="card"><Empty>No marksheet templates yet. {managesTemplates(u)
      ? <>Upload your marksheet design under <Link href="/exams/marksheets" className="link">Exams › Marksheet Templates</Link>.</>
      : 'Ask the administrator to upload the marksheet design (Exams › Marksheet Templates).'}</Empty></div>
  );
  return (
    <form action={printMarksheets.bind(null, id)} className="card" data-marksheets>
      <Back to={back} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="text-sm">Template
          <select name="template_id" defaultValue={chosen} className="input">{templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.default_flag === 'Y' ? ' (default)' : ''}</option>)}</select>
        </label>
        <label className="text-sm">Print
          <select name="background" defaultValue="Y" className="input"><option value="Y">With the design (plain paper)</option><option value="N">Text only (pre-printed marksheet paper)</option></select>
        </label>
        {sigOn && <label className="text-sm">Digital signature
          <select name="signatures" defaultValue="Y" className="input"><option value="Y">Yes – print it</option><option value="N">No – sign by hand</option></select>
        </label>}
        <button className="btn btn-primary">Print selected marksheets</button>
        {managesTemplates(u) && <Link href="/exams/marksheets" className="btn">Templates</Link>}
      </div>
      {pending > 0 && <p className="mb-2 text-sm text-amber-700">{pending} student(s) have no published result yet – their marksheets can be printed once results are published.</p>}
      {ready.length ? (
        <table className="tbl">
          <thead><tr><th className="w-8"><CheckAll name="cid" /></th><th>Student No.</th><th>Name</th><th>Class</th><th>Result</th><th>Marksheet No.</th><th>Printed</th></tr></thead>
          <tbody>{ready.map((c) => (
            <tr key={c.id}>
              <td><input type="checkbox" name="cid" value={c.id} defaultChecked={!c.serial_no} /></td>
              <td>{c.assignment_number}</td><td>{c.full_name}</td><td>{[c.class_name, c.section_name].filter(Boolean).join(' · ')}</td>
              <td>{c.result_code ? <Badge color={c.result_code === 'PASS' ? 'green' : c.result_code === 'FAIL' ? 'red' : 'gray'}>{c.result_code}</Badge> : '—'}{c.grade_rating ? ` · ${c.grade_rating}` : ''}</td>
              <td className="font-mono">{c.serial_no ?? <span className="text-slate-400">given when printed</span>}</td>
              <td className="text-xs text-slate-500">{c.print_count ? `${c.print_count}× · ${fmtDateTime(c.last_printed_at)}` : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Empty>No published results to print yet.</Empty>}
      <p className="mt-2 text-xs text-slate-500">Each student gets a marksheet number the first time it is printed; reprints keep the same number.</p>
    </form>
  );
}
