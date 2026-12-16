import 'server-only';
import { sql, type Tx, type Row } from './db';
import { notify } from './notifications';
import { fmtDate, todayISO } from './util';

/**
 * Staff who assign students to an exam: the class incharges of classes that have active students in the
 * exam's grades (within the exam's business unit / class when it has one), and the exam's examiners.
 */
export async function examStaffUsers(db: Tx | typeof sql, exam: Row) {
  const today = todayISO();
  const incharges = await db`select distinct ua.id from class_incharge ci
    join user_account ua on ua.person_id = ci.person_id and ua.active_flag = 'Y'
    where ${today}::date between ci.start_date and ci.end_date and exists (
      select 1 from assignment a
      join assignment_f af on af.id = a.id and ${today}::date between af.effective_start_date and af.effective_end_date
      join assignment_status_f st on st.id = af.assignment_status_id and ${today}::date between st.effective_start_date and st.effective_end_date and st.system_status_code = 'ACTIVE'
      where a.enterprise_id = ${exam.enterprise_id} and a.assignment_type = 'STUDENT' and af.class_id = ci.class_id and (ci.section_id is null or af.section_id = ci.section_id)
        and af.student_grade_id in (select grade_id from exam_grade where exam_id = ${exam.id})
        ${exam.business_unit_id ? db`and af.business_unit_id = ${exam.business_unit_id}` : db``} ${exam.class_id ? db`and af.class_id = ${exam.class_id}` : db``})`;
  const examiners = await db`select distinct ua.id from exam_examiner x join user_account ua on ua.person_id = x.person_id and ua.active_flag = 'Y' where x.exam_id = ${exam.id}`;
  return [...new Set([...incharges, ...examiners].map((r) => String(r.id)))];
}

/** Tell the staff an exam is scheduled and their students can be assigned. */
export async function notifyExamScheduled(db: Tx | typeof sql, examId: string, actor: string, exceptUserId?: string | null, again = false) {
  const [exam] = await db`select x.*, (select string_agg(coalesce((select name from student_grade_f g where g.id = eg.grade_id order by effective_start_date desc limit 1), '?'), ', ') from exam_grade eg where eg.exam_id = x.id) grades
    from exam x where x.id = ${examId}`;
  if (!exam) return 0;
  const users = (await examStaffUsers(db, exam)).filter((id) => id !== String(exceptUserId ?? ''));
  const [type] = await db`select meaning from lookup_value where lookup_type = 'EXAM_TYPE' and lookup_code = ${exam.exam_type_code}`;
  return notify(db, exam.enterprise_id, users, {
    category: 'INFO', code: again ? 'EXAM_REMINDER' : 'EXAM_NEW',
    vars: { exam_name: exam.name, exam_date: fmtDate(exam.exam_date), exam_type: type?.meaning ?? exam.exam_type_code, grades: exam.grades ?? '—' },
    link: `/exams/${exam.id}?tab=eligible`, actor,
  });
}
