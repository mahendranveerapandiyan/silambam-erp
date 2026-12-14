import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { canManageExam } from '@/lib/examAccess';
import { fmtDate } from '@/lib/util';
import { PageHeader, Flash, Back, Field, Select, type SP } from '@/components/ui';
import { copyExam } from '../../setupActions';

/** Exams › Copy: a new draft exam from an existing one. */
export default async function CopyExam({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_EXAM_SETUP_PRV', 'CD_CLASS_ASSESSMENT_PRV'], 'WRITE');
  const { id } = await params;
  const [e] = await sql`select e.*, y.name ay_name, (select count(*) from exam_grade g where g.exam_id = e.id)::int grades, (select count(*) from exam_subject s where s.exam_id = e.id)::int subjects,
      (select count(*) from exam_examiner x where x.exam_id = e.id)::int examiners
    from exam e join academic_year y on y.id = e.academic_year_id where e.id = ${id} and e.enterprise_id = ${u.enterpriseId}`;
  if (!e || !(await canManageExam(u, e))) notFound();
  const years = (await sql`select id, name from academic_year where enterprise_id = ${u.enterpriseId} order by start_date desc`).map((y) => ({ value: String(y.id), label: y.name }));
  return (
    <div className="max-w-3xl">
      <PageHeader title={`Copy – ${e.name}`} subtitle={`${e.ay_name} · ${fmtDate(e.exam_date)}`} actions={<Link href={`/exams/${id}`} className="btn">Back</Link>} />
      <Flash sp={await searchParams} />
      <form action={copyExam.bind(null, id)} className="card space-y-4" data-copy-exam>
        <Back to={`/exams/${id}/copy`} />
        <p className="text-sm">The copy gets the same <b>{e.grades} grade(s)</b>, <b>{e.subjects} subject line(s)</b> with their parts and evaluation templates, <b>{e.examiners} examiner(s)</b>, grading, eligibility rules and optional-subject counts. Students, marks and fees are not copied. It starts as a draft – check it and finish the setup to schedule it (staff are then notified).</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="New exam name *" className="sm:col-span-3"><input name="name" required defaultValue={`${e.name} (copy)`} className="input" /></Field>
          <Field label="Academic Year *"><Select name="academic_year_id" options={years} value={String(e.academic_year_id)} empty={false} /></Field>
          <Field label="Exam Date *"><input type="date" name="exam_date" required className="input" /></Field>
        </div>
        <button className="btn btn-primary">Create copy</button>
      </form>
    </div>
  );
}
