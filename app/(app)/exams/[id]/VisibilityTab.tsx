import type { Row } from '@/lib/db';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { LEVELS, rulesOf, scopeOptions, visibility } from '@/lib/examRelease';
import { Back, Badge, Empty } from '@/components/ui';
import { ConfirmButton, ShowFor } from '@/components/client';
import { saveRelease, deleteRelease } from '../actions';

/** Exam › Visibility: from when students and parents see the results and the marksheets, per part of the school. */
export async function VisibilityTab({ exam, back, manage }: { exam: Row; back: string; manage: boolean }) {
  const id = String(exam.id);
  const [rules, opts] = await Promise.all([rulesOf(exam), scopeOptions(exam)]);
  const cands = await sql`select c.id, c.published_flag, a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = c.person_id order by effective_start_date desc limit 1) full_name,
      (select name from class_f f where f.id = af.class_id order by f.effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = af.section_id order by f.effective_start_date desc limit 1) section_name
    from exam_candidate c join assignment a on a.id = c.assignment_id join exam e on e.id = c.exam_id
    left join assignment_f af on af.id = a.id and e.exam_date between af.effective_start_date and af.effective_end_date
    where c.exam_id = ${id} order by class_name nulls last, section_name nulls last, full_name`;
  const vis = await visibility(cands.map((c) => String(c.id)));
  const lvl = (k: string) => LEVELS.find(([x]) => x === k)?.[1] ?? k;
  const when = (v: { visible: boolean; from: Date | null; rule: Row | null } | undefined, type: 'RESULT' | 'MARKSHEET', published: boolean) => {
    if (!published) return <span className="text-slate-400">not published</span>;
    if (!v) return '—';
    if (v.visible) return <Badge color="green">Visible{v.from ? ` since ${fmtDateTime(v.from)}` : ''}</Badge>;
    if (v.from) return <Badge color="blue">From {fmtDateTime(v.from)}</Badge>;
    return <Badge color="gray">{type === 'MARKSHEET' && !v.rule ? 'Not released' : 'Hidden'}</Badge>;
  };
  const visibleR = cands.filter((c) => vis.get(String(c.id))?.result.visible).length;
  const visibleM = cands.filter((c) => vis.get(String(c.id))?.marksheet.visible).length;
  return (
    <div className="space-y-4" data-visibility>
      <div className="card">
        <h2 className="h2 mb-1">When students &amp; parents see results and marksheets</h2>
        <p className="muted mb-3">Set a date and time per part of the school. For each student the most specific rule wins: section, then class, grade, branch, business unit, legal employer, whole school.
          Without a rule, <b>results</b> show as soon as they are published and <b>marksheets</b> are not shown in the portal. A marksheet never shows before its result. Students and parents are notified when theirs becomes visible.</p>
        {rules.length ? (
          <table className="tbl mb-2"><thead><tr><th>For</th><th>What</th><th>Visible from</th>{manage && <th />}</tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.id}><td>{lvl(r.scope_level)}{r.scope_level !== 'ENTERPRISE' && <> · <b>{r.scope_name}</b></>}</td><td>{r.release_type === 'RESULT' ? 'Results' : 'Marksheet'}</td>
                <td>{r.visible_from ? fmtDateTime(r.visible_from) : <Badge color="gray">Kept hidden</Badge>}</td>
                {manage && <td><form action={deleteRelease.bind(null, id, String(r.id))}><Back to={back} /><ConfirmButton className="text-sm text-red-600 hover:underline" message="Remove this rule?">Remove</ConfirmButton></form></td>}</tr>
            ))}</tbody></table>
        ) : <Empty>No rules – results show on publishing; marksheets are not shown in the portal.</Empty>}
      </div>
      {manage && (
        <form action={saveRelease.bind(null, id)} className="card grid gap-3 sm:grid-cols-4" data-release-form>
          <Back to={back} />
          <h2 className="h2 sm:col-span-4">Add / change a rule</h2>
          <label className="text-sm">What
            <select name="what" className="input" defaultValue="BOTH"><option value="BOTH">Results and marksheet</option><option value="RESULT">Results only</option><option value="MARKSHEET">Marksheet only</option></select></label>
          <label className="text-sm">For
            <select name="level" className="input" defaultValue="ENTERPRISE">{[...LEVELS].reverse().map(([k, l]) => <option key={k} value={k} disabled={k !== 'ENTERPRISE' && !(opts[k]?.length)}>{l}</option>)}</select></label>
          {LEVELS.filter(([k]) => k !== 'ENTERPRISE').map(([k, l]) => (
            <label key={k} className="text-sm" data-show-for-level={k}>{l}
              <select name={`scope_${k}`} className="input">{(opts[k] ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          ))}
          <ShowFor select="level" />
          <label className="text-sm">When
            <select name="when" className="input" defaultValue="DATE"><option value="DATE">Visible from a date &amp; time</option><option value="HOLD">Keep hidden (no date yet)</option></select></label>
          <label className="text-sm" data-show-for-when="DATE">Visible from
            <input type="datetime-local" name="visible_from" className="input" /></label>
          <ShowFor select="when" />
          <div className="self-end sm:col-span-4"><button className="btn btn-primary">Save rule</button>
            <span className="ml-2 text-xs text-slate-500">Saving the same “for” and “what” again changes its date.</span></div>
        </form>
      )}
      <div className="card">
        <h2 className="h2 mb-2">Students <span className="text-sm font-normal text-slate-500">· results visible now: {visibleR} · marksheets visible now: {visibleM}</span></h2>
        {cands.length ? (
          <table className="tbl"><thead><tr><th>Student No.</th><th>Name</th><th>Class</th><th>Result</th><th>Marksheet</th></tr></thead>
            <tbody>{cands.map((c) => { const v = vis.get(String(c.id)); const pub = c.published_flag === 'Y'; return (
              <tr key={c.id}><td>{c.assignment_number}</td><td>{c.full_name}</td><td>{[c.class_name, c.section_name].filter(Boolean).join(' · ')}</td>
                <td>{when(v?.result, 'RESULT', pub)}</td><td>{when(v?.marksheet, 'MARKSHEET', pub)}</td></tr>); })}</tbody></table>
        ) : <Empty>No students yet.</Empty>}
      </div>
    </div>
  );
}
