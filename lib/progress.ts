import 'server-only';
import { sql, type Row } from './db';
import { can, type SessionUser } from './auth';
import { notify } from './notifications';
import { visibility } from './examRelease';
import { fmtDate, todayISO } from './util';

/*
 * Progress cards. A template (Exams › Progress Card Templates) is an ordered list of sections:
 *   EXAM_RESULTS – marks of one or several exams (chosen when the cards are made)
 *   ATTENDANCE   – present / absent / % over the card's period
 *   REMARKS      – a text the staff write for each student (e.g. class incharge's remarks)
 *   TEXT         – a fixed text on every card (instructions, signature lines …)
 * Cards are made for a class (or section) and a period; the class incharge writes the remarks and
 * publishes them – the card is then frozen (snapshot) and students / parents see it in the portal.
 */

export const SECTION_TYPES: [string, string][] = [['EXAM_RESULTS', 'Exam results'], ['ATTENDANCE', 'Attendance'], ['REMARKS', 'Staff remarks / comments'], ['TEXT', 'Fixed text']];
export const managesAllCards = (u: SessionUser) => u.roles.includes('ADMIN') || can(u, 'CD_PROGRESS_TEMPLATE_PRV', 'WRITE');

/** Classes / sections the user makes cards for: all (administrators) or those they are class incharge of. */
export async function cardClasses(u: SessionUser, asOf = todayISO()) {
  const all = managesAllCards(u);
  return sql`select distinct cf.id class_id, s.id section_id, bf.name || ' › ' || cf.name || ' › ' || sf.name label, cf.name class_name, sf.name section_name
    from section s join section_f sf on sf.id = s.id and ${asOf}::date between sf.effective_start_date and sf.effective_end_date
    join class_f cf on cf.id = sf.class_id and ${asOf}::date between cf.effective_start_date and cf.effective_end_date
    join business_unit_f bf on bf.id = cf.business_unit_id and ${asOf}::date between bf.effective_start_date and bf.effective_end_date
    where s.enterprise_id = ${u.enterpriseId} ${all ? sql`` : sql`and exists (select 1 from class_incharge ci where ci.person_id = ${u.personId ?? 0}
      and ${asOf}::date between ci.start_date and ci.end_date and ci.class_id = cf.id and (ci.section_id is null or ci.section_id = s.id))`}
    order by label`;
}

/** May the user work on (remarks, publish) this batch? */
export async function canWorkOn(u: SessionUser, b: Row) {
  if (String(b.enterprise_id) !== String(u.enterpriseId)) return false;
  if (managesAllCards(u)) return true;
  if (!can(u, 'CD_PROGRESS_CARD_PRV', 'WRITE') || !u.personId) return false;
  const [r] = await sql`select 1 from class_incharge where person_id = ${u.personId} and class_id = ${b.class_id} and (section_id is null or ${b.section_id ?? null}::bigint is null or section_id = ${b.section_id})
    and start_date <= ${b.period_to} and end_date >= ${b.period_from}`;
  return !!r;
}

export async function templateSections(templateId: string | number) {
  return sql`select * from progress_template_section where template_id = ${templateId} order by seq, id`;
}

/** The students of a class (section) on a date. */
export async function classStudents(classId: string, sectionId: string | null, date: string) {
  return sql`select a.person_id, a.assignment_number from assignment a
    join assignment_f af on af.id = a.id and ${date}::date between af.effective_start_date and af.effective_end_date
    join assignment_status_f st on st.id = af.assignment_status_id and ${date}::date between st.effective_start_date and st.effective_end_date and st.system_status_code = 'ACTIVE'
    where a.assignment_type = 'STUDENT' and af.class_id = ${classId} ${sectionId ? sql`and af.section_id = ${sectionId}` : sql``}`;
}

export type CardData = {
  student: Record<string, string | null>;
  sections: { id: string; type: string; title: string; data: any }[];
};

/** Everything a card shows, worked out now. */
export async function buildCard(b: Row, card: Row): Promise<CardData> {
  const pid = String(card.person_id);
  const [s] = await sql`select a.assignment_number, p.person_number, p.date_of_birth,
      (select trim(concat_ws(' ', first_name, middle_name, last_name)) from person_f f where f.id = a.person_id order by effective_start_date desc limit 1) name,
      (select name from class_f f where f.id = af.class_id order by effective_start_date desc limit 1) class_name,
      (select name from section_f f where f.id = af.section_id order by effective_start_date desc limit 1) section_name,
      (select name from student_grade_f g where g.id = af.student_grade_id order by effective_start_date desc limit 1) grade_name,
      (select name from business_unit_f f where f.id = af.business_unit_id order by effective_start_date desc limit 1) bu_name,
      (select string_agg(trim(concat_ws(' ', pf.first_name, pf.last_name)), ', ' order by ci.primary_flag desc, ci.id) from class_incharge ci
         join lateral (select first_name, last_name from person_f x where x.id = ci.person_id order by effective_start_date desc limit 1) pf on true
         where ci.class_id = af.class_id and (ci.section_id is null or ci.section_id = af.section_id) and ${b.period_to}::date between ci.start_date and ci.end_date) incharges,
      (select name from academic_year y where y.id = ${b.academic_year_id ?? 0}) ay_name
    from assignment a join person p on p.id = a.person_id
    left join assignment_f af on af.id = a.id and ${b.period_to}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${pid} and a.assignment_type = 'STUDENT'`;
  const student = { name: s?.name ?? '', number: s?.assignment_number ?? '', person_number: s?.person_number ?? '', class: s?.class_name ?? '', section: s?.section_name ?? '',
    grade: s?.grade_name ?? '', business_unit: s?.bu_name ?? '', incharges: s?.incharges ?? '', academic_year: s?.ay_name ?? '', dob: s?.date_of_birth ? fmtDate(s.date_of_birth) : '',
    period: `${fmtDate(b.period_from)} to ${fmtDate(b.period_to)}` };
  const out: CardData['sections'] = [];
  for (const sec of await templateSections(b.template_id)) {
    const cfg = sec.config ?? {};
    let data: any = null;
    if (sec.section_type === 'EXAM_RESULTS') {
      const exams = [];
      for (const exId of (b.exam_ids ?? []) as (string | number)[]) {
        const [c] = await sql`select c.*, x.name exam_name, x.exam_date, x.grading_scale_id from exam_candidate c join exam x on x.id = c.exam_id where c.exam_id = ${exId} and c.person_id = ${pid}`;
        if (!c) { const [x] = await sql`select name, exam_date from exam where id = ${exId}`; exams.push({ exam: x?.name ?? 'Exam', date: x?.exam_date ? fmtDate(x.exam_date) : '', sat: false }); continue; }
        // only results released to students & parents (Exam › Visibility) go on a progress card
        if (c.published_flag !== 'Y' || !(await visibility([String(c.id)])).get(String(c.id))?.result.visible) { exams.push({ exam: c.exam_name, date: fmtDate(c.exam_date), sat: true, published: false }); continue; }
        const subs = await sql`select es.id, es.max_marks, es.optional_flag, (select name from subject_f f where f.id = es.subject_id order by effective_start_date desc limit 1) subject, m.marks, m.absent_flag, m.pass_flag, m.grade_rating
          from exam_subject es left join exam_mark m on m.exam_subject_id = es.id and m.candidate_id = ${c.id}
          where es.exam_id = ${exId} and (es.grade_id is null or es.grade_id = ${c.current_grade_id})
            and (es.optional_flag = 'N' or exists (select 1 from exam_candidate_subject x where x.candidate_id = ${c.id} and x.exam_subject_id = es.id))
          order by es.display_seq, es.id`;
        const result = (await sql`select meaning from lookup_value where lookup_type = 'EXAM_RESULT' and lookup_code = ${c.result_code}`)[0]?.meaning ?? c.result_code;
        exams.push({ exam: c.exam_name, date: fmtDate(c.exam_date), sat: true, published: true, total: c.total_marks === null ? null : Number(c.total_marks), pct: c.percentage === null ? null : Number(c.percentage),
          rating: c.grade_rating, result, subjects: subs.map((x) => ({ subject: x.subject, max: x.max_marks === null ? null : Number(x.max_marks), marks: x.absent_flag === 'Y' ? 'AB' : x.marks === null ? (x.grade_rating ?? null) : Number(x.marks), pass: x.pass_flag })) });
      }
      data = { exams, show: { marks: cfg.show_marks !== false, total: cfg.show_total !== false, pct: cfg.show_pct !== false, rating: cfg.show_rating !== false, result: cfg.show_result !== false } };
    } else if (sec.section_type === 'ATTENDANCE') {
      const rows = await sql`select lv.tag, count(*)::int n from student_attendance sa join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = sa.status_code
        where sa.person_id = ${pid} and sa.attendance_date between ${b.period_from} and ${b.period_to} group by lv.tag`;
      const n = (t: string | null) => rows.filter((r) => r.tag === t).reduce((x, r) => x + r.n, 0);
      const present = n('PRESENT'), half = n('HALF'), absent = n('ABSENT'), excluded = n('EXCLUDE');
      const counted = rows.reduce((x, r) => x + r.n, 0) - excluded;
      const monthly = cfg.monthly ? await sql`select to_char(sa.attendance_date, 'YYYY-MM') m, count(*) filter (where lv.tag = 'PRESENT')::float + 0.5 * count(*) filter (where lv.tag = 'HALF') p,
          count(*) filter (where lv.tag is distinct from 'EXCLUDE')::int n
        from student_attendance sa join lookup_value lv on lv.lookup_type = 'ATTENDANCE_STATUS' and lv.lookup_code = sa.status_code
        where sa.person_id = ${pid} and sa.attendance_date between ${b.period_from} and ${b.period_to} group by 1 order by 1` : [];
      data = { present, half, absent, other: Math.max(0, counted - present - half - absent), days: counted, pct: counted ? Math.round(((present + half / 2) / counted) * 1000) / 10 : null,
        monthly: monthly.map((r) => ({ month: r.m, pct: r.n ? Math.round((Number(r.p) / r.n) * 1000) / 10 : null, days: r.n })) };
    } else if (sec.section_type === 'REMARKS') {
      data = { text: card.remarks?.[String(sec.id)] ?? '', by: cfg.by ?? '' };
    } else data = { text: cfg.text ?? '' };
    out.push({ id: String(sec.id), type: sec.section_type, title: sec.title, data });
  }
  return { student, sections: out };
}

/** The card to show: the frozen copy once published, otherwise worked out now. */
export async function cardData(b: Row, card: Row): Promise<CardData> {
  return b.status_code === 'PUBLISHED' && card.snapshot ? (card.snapshot as CardData) : buildCard(b, card);
}

/** Publish: freeze every card and tell the students and parents. */
export async function publishBatch(u: SessionUser, batchId: string) {
  const [b] = await sql`select * from progress_card_batch where id = ${batchId} and enterprise_id = ${u.enterpriseId}`;
  if (!b) throw new Error('Not found');
  if (!(await canWorkOn(u, b))) throw new Error('Only the class incharge (or an administrator) can publish these cards');
  if (b.status_code === 'PUBLISHED') throw new Error('Already published');
  const cards = await sql`select * from progress_card where batch_id = ${batchId}`;
  if (!cards.length) throw new Error('There are no students on these cards');
  const remarkSecs = (await templateSections(b.template_id)).filter((s) => s.section_type === 'REMARKS' && s.config?.required);
  const missing = cards.filter((c) => remarkSecs.some((s) => !String(c.remarks?.[String(s.id)] ?? '').trim()));
  if (missing.length) throw new Error(`${missing.length} card(s) still need the required remarks (${remarkSecs.map((s) => s.title).join(', ')})`);
  for (const c of cards) await sql`update progress_card set snapshot = ${(await buildCard(b, c)) as any} where id = ${c.id}`;
  await sql`update progress_card_batch set status_code = 'PUBLISHED', published_by = ${u.username}, published_at = now() where id = ${batchId}`;
  // one message per student (so it can name the student), to the student's and their parents' logins
  let n = 0;
  for (const c of cards) {
    const users = await sql`select distinct ua.id from user_account ua where ua.active_flag = 'Y' and (ua.person_id = ${c.person_id}
      or exists (select 1 from user_student_access x where x.user_id = ua.id and x.person_id = ${c.person_id}))
      and exists (select 1 from user_role r where r.user_id = ua.id and r.role_code in ('PARENT', 'STUDENT'))`;
    n += await notify(sql, u.enterpriseId, users.map((r) => String(r.id)), { category: 'INFO', code: 'PROGRESS_CARD',
      vars: { person_id: c.person_id, card_title: b.title, period: `${fmtDate(b.period_from)} – ${fmtDate(b.period_to)}` }, link: '/portal/progress', actor: u.displayName });
  }
  return { cards: cards.length, told: n };
}
