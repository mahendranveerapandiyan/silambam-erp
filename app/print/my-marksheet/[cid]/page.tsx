import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { visibility } from '@/lib/examRelease';
import { ensureSerial, fontOptions, marksheetData, portalTemplate } from '@/lib/marksheets';
import { fmtDateTime } from '@/lib/util';
import { PrintSheets } from '../../PrintSheets';

/** A student's / parent's own marksheet, once it is released (Exam › Visibility). */
export default async function MyMarksheet({ params }: { params: Promise<{ cid: string }> }) {
  const u = await requireUser();
  const { cid } = await params;
  if (!/^\d+$/.test(cid)) notFound();
  const [c] = await sql`select c.id, c.person_id, c.exam_id from exam_candidate c join exam e on e.id = c.exam_id
    where c.id = ${cid} and e.enterprise_id = ${u.enterpriseId}
      and (c.person_id = ${u.personId ?? 0} or exists (select 1 from user_student_access a where a.user_id = ${u.id} and a.person_id = c.person_id))`;
  if (!c) notFound();
  const back = `/portal?s=${c.person_id}`;
  const v = (await visibility([cid])).get(cid);
  const [exam] = await sql`select * from exam where id = ${c.exam_id}`;
  const t = await portalTemplate(exam);
  if (!v?.marksheet.visible || !t) {
    return (
      <div className="mx-auto max-w-lg p-6"><div className="card">
        <h1 className="h2 mb-2">{exam.name}</h1>
        <p>{!t ? 'The marksheet is not available yet.' : v?.marksheet.from && v.result.visible ? `The marksheet can be viewed from ${fmtDateTime(v.marksheet.from)}.` : 'The marksheet is not available yet.'}</p>
        <a href={back} className="btn mt-3">Back</a>
      </div></div>
    );
  }
  const serial = await ensureSerial(exam, t.id, cid, u.username);
  const data = await marksheetData(exam, [cid], new Map([[cid, serial]]));
  return <PrintSheets t={t} fonts={await fontOptions(u.enterpriseId)} background back={back} note={exam.name} pages={data.has(cid) ? [{ key: cid, data: data.get(cid)! }] : []} />;
}
