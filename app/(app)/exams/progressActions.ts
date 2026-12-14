'use server';
import { sql } from '@/lib/db';
import { requirePriv, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { SECTION_TYPES, cardClasses, canWorkOn, classStudents, publishBatch } from '@/lib/progress';

// ------------------------------------------------------------------ templates
export async function saveTemplate(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, '/exams/progress/templates'), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the template name');
    const v = { name: o.name, description: o.description, active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date() };
    if (id) { await sql`update progress_template set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`; return { msg: `${o.name} saved.` }; }
    const [t] = await sql`insert into progress_template ${sql({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })} returning id`;
    // a sensible starting layout – change it as needed
    const rows: [string, string, Record<string, unknown>][] = [['EXAM_RESULTS', 'Exam Results', {}], ['ATTENDANCE', 'Attendance', {}], ['REMARKS', "Class Incharge's Remarks", { by: 'Class Incharge', required: true }], ['TEXT', 'Signatures', { text: 'Class Incharge: ____________        Parent: ____________' }]];
    for (const [i, [type, title, config]] of rows.entries()) await sql`insert into progress_template_section (template_id, seq, section_type, title, config) values (${t.id}, ${(i + 1) * 10}, ${type}, ${title}, ${config as any})`;
    return { to: `/exams/progress/templates/${t.id}`, msg: `${o.name} created with four sections to start from – change, add or remove them.` };
  });
}

async function ownTemplate(u: SessionUser, id: string) {
  const [t] = await sql`select * from progress_template where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!t) throw new Error('Template not found');
  return t;
}

export async function saveSection(templateId: string, sectionId: string | null, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, `/exams/progress/templates/${templateId}`), async () => {
    await ownTemplate(u, templateId);
    const o = formObj(fd);
    if (fd.get('_delete') && sectionId) { await sql`delete from progress_template_section where id = ${sectionId} and template_id = ${templateId}`; return { msg: 'Section removed.' }; }
    const type = SECTION_TYPES.some(([k]) => k === o.section_type) ? o.section_type! : null;
    if (!type) throw new Error('Choose the section type');
    if (!o.title) throw new Error('Enter the section title');
    const config: Record<string, unknown> = type === 'EXAM_RESULTS'
      ? { mode: o.mode === 'ONE' ? 'ONE' : 'MANY', show_marks: o.show_marks === 'Y', show_total: o.show_total === 'Y', show_pct: o.show_pct === 'Y', show_rating: o.show_rating === 'Y', show_result: o.show_result === 'Y' }
      : type === 'ATTENDANCE' ? { monthly: o.monthly === 'Y' }
      : type === 'REMARKS' ? { by: o.by ?? '', required: o.required === 'Y' }
      : { text: o.text ?? '' };
    const v = { section_type: type, title: o.title, seq: Number(o.seq || 10), config: config as any };
    if (sectionId) await sql`update progress_template_section set ${sql(v)} where id = ${sectionId} and template_id = ${templateId}`;
    else await sql`insert into progress_template_section ${sql({ ...v, template_id: templateId })}`;
    return { msg: `Section “${o.title}” saved.` };
  });
}

// ------------------------------------------------------------------ cards
export async function createBatch(fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, '/exams/progress'), async () => {
    const o = formObj(fd);
    if (!o.template_id || !o.title || !o.cls || !o.period_from || !o.period_to) throw new Error('Template, title, class and period are required');
    if (o.period_to < o.period_from) throw new Error('The period ends before it starts');
    const [classId, sectionId] = o.cls.split(':');
    if (!(await cardClasses(u, o.period_to)).some((c) => String(c.class_id) === classId && String(c.section_id) === sectionId)) throw new Error('You can make progress cards for your own classes only');
    const [t] = await sql`select id from progress_template where id = ${o.template_id} and enterprise_id = ${u.enterpriseId} and active_flag = 'Y'`;
    if (!t) throw new Error('Template not found');
    const secs = await sql`select config from progress_template_section where template_id = ${t.id} and section_type = 'EXAM_RESULTS'`;
    const exams = [...new Set(fd.getAll('exam_ids').map(String).filter(Boolean))];
    if (secs.length && !exams.length) throw new Error('This template shows exam results – choose the exam(s)');
    if (secs.some((s) => s.config?.mode === 'ONE') && exams.length > 1) throw new Error('This template shows one exam – choose only one');
    const [ay] = await sql`select id from academic_year where enterprise_id = ${u.enterpriseId} and ${o.period_to}::date between start_date and end_date`;
    const students = await classStudents(classId, sectionId, o.period_to);
    if (!students.length) throw new Error('No active students in that class / section at the end of the period');
    const id = await sql.begin(async (tx) => {
      const [b] = await tx`insert into progress_card_batch ${tx({ enterprise_id: u.enterpriseId, template_id: t.id, title: o.title, academic_year_id: ay?.id ?? null, class_id: classId, section_id: sectionId,
        period_from: o.period_from, period_to: o.period_to, exam_ids: exams, created_by: u.username })} returning id`;
      for (const s of students) await tx`insert into progress_card (batch_id, person_id) values (${b.id}, ${s.person_id}) on conflict do nothing`;
      return String(b.id);
    });
    return { to: `/exams/progress/${id}`, msg: `${students.length} progress card(s) made. Write the remarks, check the cards, then publish.` };
  });
}

async function batchFor(u: SessionUser, id: string) {
  const [b] = await sql`select * from progress_card_batch where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!b) throw new Error('Not found');
  if (!(await canWorkOn(u, b))) throw new Error('Only the class incharge (or an administrator) can change these cards');
  return b;
}

export async function saveRemarks(batchId: string, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, `/exams/progress/${batchId}`), async () => {
    const b = await batchFor(u, batchId);
    if (b.status_code === 'PUBLISHED') throw new Error('Published cards cannot be changed – unpublish first');
    const cards = await sql`select id, remarks from progress_card where batch_id = ${batchId}`;
    let n = 0;
    for (const c of cards) {
      const r = { ...(c.remarks ?? {}) };
      let changed = false;
      for (const [k, v] of fd.entries()) {
        const m = k.match(/^rm_(\d+)_(\d+)$/);
        if (!m || m[1] !== String(c.id)) continue;
        const text = String(v).trim().slice(0, 2000);
        if ((r[m[2]] ?? '') !== text) { r[m[2]] = text; changed = true; }
      }
      if (changed) { await sql`update progress_card set remarks = ${r as any} where id = ${c.id}`; n++; }
    }
    return { msg: `Remarks saved${n ? ` for ${n} student(s)` : ' (no changes)'}.` };
  });
}

export async function publishCards(batchId: string, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, `/exams/progress/${batchId}`), async () => {
    const r = await publishBatch(u, batchId);
    return { msg: `${r.cards} progress card(s) published. ${r.told} student / parent login(s) notified.` };
  });
}

export async function unpublishCards(batchId: string, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, `/exams/progress/${batchId}`), async () => {
    const b = await batchFor(u, batchId);
    if (b.status_code !== 'PUBLISHED') throw new Error('Not published');
    await sql`update progress_card set snapshot = null where batch_id = ${batchId}`;
    await sql`update progress_card_batch set status_code = 'DRAFT', published_by = null, published_at = null where id = ${batchId}`;
    return { msg: 'The cards are back to draft – students and parents no longer see them until you publish again.' };
  });
}

export async function refreshStudents(batchId: string, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, `/exams/progress/${batchId}`), async () => {
    const b = await batchFor(u, batchId);
    if (b.status_code === 'PUBLISHED') throw new Error('Published cards cannot be changed');
    let n = 0;
    for (const s of await classStudents(String(b.class_id), b.section_id ? String(b.section_id) : null, b.period_to))
      n += (await sql`insert into progress_card (batch_id, person_id) values (${batchId}, ${s.person_id}) on conflict do nothing returning id`).length;
    return { msg: n ? `${n} new student(s) added.` : 'Every student of the class already has a card.' };
  });
}

export async function deleteBatch(batchId: string, fd: FormData) {
  const u = await requirePriv('CD_PROGRESS_CARD_PRV', 'WRITE');
  await act(backOf(fd, '/exams/progress'), async () => {
    const b = await batchFor(u, batchId);
    if (b.status_code === 'PUBLISHED') throw new Error('Unpublish the cards before deleting them');
    await sql`delete from progress_card_batch where id = ${batchId}`;
    return { to: '/exams/progress', msg: `${b.title} deleted.` };
  });
}
