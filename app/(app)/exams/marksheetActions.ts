'use server';
import { sql } from '@/lib/db';
import { requirePriv, requireUser, assertPriv, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { defaultLayout, validFont } from '@/lib/marksheetLayout';
import { backgroundImage, cleanLayout, fontFile, signatureImage, issueNumbers, printableCandidates, printsAll } from '@/lib/marksheets';

const BASE = '/exams/marksheets';

async function ownTemplate(u: SessionUser, id: string) {
  const [t] = await sql`select * from marksheet_template where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!t) throw new Error('Template not found');
  return t;
}

function numbering(o: Record<string, string | null>) {
  const pad = Number(o.serial_pad ?? 4), next = Number(o.serial_next ?? 1);
  if (!Number.isInteger(pad) || pad < 1 || pad > 10) throw new Error('Number of digits must be between 1 and 10');
  if (!Number.isInteger(next) || next < 1) throw new Error('Next number must be a whole number of 1 or more');
  return { serial_prefix: (o.serial_prefix ?? '').slice(0, 20) || null, serial_pad: pad, serial_next: next };
}

export async function createMarksheetTemplate(fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, BASE), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the template name');
    const img = await backgroundImage(fd.get('background'));
    if (!img) throw new Error('Upload the marksheet design (an image of the blank marksheet)');
    const [{ n }] = await sql`select count(*)::int n from marksheet_template where enterprise_id = ${u.enterpriseId}`;
    const [t] = await sql`insert into marksheet_template ${sql({
      enterprise_id: u.enterpriseId, name: o.name, description: o.description, bg_mime: img.mime, bg_data: img.data, bg_width: img.width, bg_height: img.height,
      elements: defaultLayout() as any, ...numbering(o), default_flag: n === 0 ? 'Y' : 'N', created_by: u.username, last_updated_by: u.username,
    })} returning id`;
    return { to: `${BASE}/${t.id}`, msg: `${o.name} created. A starting layout has been placed – drag each box onto the lines of your design and save.` };
  });
}

export async function saveMarksheetTemplate(id: string, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, `${BASE}/${id}`), async () => {
    const t = await ownTemplate(u, id);
    const o = formObj(fd);
    if (o._part === 'layout') {
      const els = await cleanLayout(u.enterpriseId, o.elements);
      const sigIds = [...new Set(els.filter((e) => e.kind === 'signature').map((e) => e.sig!))];
      if (sigIds.length) {
        const ok = new Set((await sql`select id from marksheet_signature where enterprise_id = ${u.enterpriseId} and id in ${sql(sigIds)}`).map((r) => String(r.id)));
        if (sigIds.some((x) => !ok.has(x))) throw new Error('A signature on the layout no longer exists – choose another');
      }
      const font = validFont(o.font) ? o.font! : t.font;
      if (font.startsWith('custom:')) { const [f] = await sql`select 1 from marksheet_font where id = ${font.slice(7)} and enterprise_id = ${u.enterpriseId}`; if (!f) throw new Error('That uploaded font no longer exists – choose another'); }
      await sql`update marksheet_template set elements = ${els as any}, font = ${font}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
      return { msg: `Layout saved (${els.length} item${els.length === 1 ? '' : 's'} on the page).` };
    }
    if (!o.name) throw new Error('Enter the template name');
    const img = await backgroundImage(fd.get('background'));
    const v: Record<string, unknown> = { name: o.name, description: o.description, ...numbering(o), active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date() };
    if (img) Object.assign(v, { bg_mime: img.mime, bg_data: img.data, bg_width: img.width, bg_height: img.height });
    await sql.begin(async (tx) => {
      if (o.default_flag === 'Y') await tx`update marksheet_template set default_flag = 'N' where enterprise_id = ${u.enterpriseId} and id <> ${id}`;
      await tx`update marksheet_template set ${tx({ ...v, default_flag: o.default_flag === 'Y' ? 'Y' : 'N' })} where id = ${id}`;
    });
    const resized = img && t.bg_width && Math.abs(img.width / img.height - t.bg_width / t.bg_height) > 0.02;
    return { msg: `${o.name} saved.${img ? ' New design uploaded.' : ''}${resized ? ' The new design has a different shape – check the positions on the layout.' : ''}` };
  });
}

export async function copyMarksheetTemplate(id: string, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, `${BASE}/${id}`), async () => {
    const t = await ownTemplate(u, id);
    const [c] = await sql`insert into marksheet_template (enterprise_id, name, description, bg_mime, bg_data, bg_width, bg_height, elements, font, serial_prefix, serial_next, serial_pad, created_by, last_updated_by)
      values (${u.enterpriseId}, ${`${t.name} (copy)`}, ${t.description}, ${t.bg_mime}, ${t.bg_data}, ${t.bg_width}, ${t.bg_height}, ${t.elements}, ${t.font}, ${t.serial_prefix}, ${t.serial_next}, ${t.serial_pad}, ${u.username}, ${u.username}) returning id`;
    return { to: `${BASE}/${c.id}`, msg: `Copied to “${t.name} (copy)” – upload a different design or change the layout.` };
  });
}

export async function deleteMarksheetTemplate(id: string, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, `${BASE}/${id}`), async () => {
    const t = await ownTemplate(u, id);
    await sql`delete from marksheet_template where id = ${id}`;
    return { to: BASE, msg: `${t.name} deleted. Marksheet numbers already given keep their numbers.` };
  });
}

/** Number and print the chosen candidates' marksheets with a template. */
export async function printMarksheets(examId: string, fd: FormData) {
  const u = await requireUser();
  const back = backOf(fd, `/exams/${examId}?tab=marksheets`);
  await act(back, async () => {
    if (!printsAll(u)) assertPriv(u, 'CD_MARKSHEET_PRV', 'WRITE');
    const [exam] = await sql`select * from exam where id = ${examId} and enterprise_id = ${u.enterpriseId}`;
    if (!exam) throw new Error('Exam not found');
    const o = formObj(fd);
    const [t] = o.template_id ? await sql`select * from marksheet_template where id = ${o.template_id} and enterprise_id = ${u.enterpriseId} and active_flag = 'Y' and bg_data is not null` : [];
    if (!t) throw new Error('Choose a marksheet template');
    const allowed = new Set((await printableCandidates(u, exam)).map((c) => String(c.id)));
    const ids = fd.getAll('cid').map(String).filter((x) => allowed.has(x));
    if (!ids.length) throw new Error('Tick the students whose marksheets you want to print (only published results can be printed)');
    await issueNumbers(u, exam, t, ids);
    return { to: `/print/marksheets/${examId}?t=${t.id}&bg=${o.background === 'N' ? 0 : 1}${o.signatures === 'N' ? '&sg=0' : ''}&c=${ids.join(',')}`, msg: `${ids.length} marksheet(s) ready to print` };
  });
}

// ------------------------------------------------------------------ fonts
export async function uploadMarksheetFont(fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, BASE), async () => {
    const f = await fontFile(fd.get('font_file'));
    if (!f) throw new Error('Choose the font file');
    const name = (formObj(fd).font_name || f.name).slice(0, 60);
    const [ex] = await sql`select id from marksheet_font where enterprise_id = ${u.enterpriseId} and lower(name) = lower(${name})`;
    if (ex) throw new Error(`A font called “${name}” is already uploaded – give this one another name`);
    await sql`insert into marksheet_font (enterprise_id, name, mime, data, created_by) values (${u.enterpriseId}, ${name}, ${f.mime}, ${f.data}, ${u.username})`;
    return { msg: `Font “${name}” uploaded – choose it as the page font or for any box.` };
  });
}

export async function deleteMarksheetFont(id: string, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, BASE), async () => {
    const [f] = await sql`select name from marksheet_font where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!f) throw new Error('Font not found');
    const key = `custom:${id}`;
    const used = await sql`select name from marksheet_template where enterprise_id = ${u.enterpriseId} and (font = ${key} or exists (select 1 from jsonb_array_elements(elements) e where e->>'font' = ${key}))`;
    if (used.length) throw new Error(`“${f.name}” is used by ${used.map((x) => x.name).join(', ')} – choose another font there first`);
    await sql`delete from marksheet_font where id = ${id}`;
    return { msg: `Font “${f.name}” deleted.` };
  });
}

// ------------------------------------------------------------------ signatures
export async function saveMarksheetSignature(id: string | null, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, BASE), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter whose signature this is (e.g. Director of Examination)');
    const img = await signatureImage(fd.get('image'), o.drawn);
    if (id) {
      const [s] = await sql`select id from marksheet_signature where id = ${id} and enterprise_id = ${u.enterpriseId}`;
      if (!s) throw new Error('Signature not found');
      await sql`update marksheet_signature set ${sql({ name: o.name, title: o.title, ...(img ?? {}), last_updated_by: u.username, last_update_date: new Date() })} where id = ${id}`;
      return { msg: `Signature “${o.name}” saved.${img ? ' New signature image in use on every template.' : ''}` };
    }
    if (!img) throw new Error('Draw the signature in the box or upload a picture of it');
    await sql`insert into marksheet_signature ${sql({ enterprise_id: u.enterpriseId, name: o.name, title: o.title, ...img, created_by: u.username, last_updated_by: u.username })}`;
    return { msg: `Signature “${o.name}” added – place it on a template with “+ Signature”.` };
  });
}

export async function deleteMarksheetSignature(id: string, fd: FormData) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV', 'WRITE');
  await act(backOf(fd, BASE), async () => {
    const [s] = await sql`select name from marksheet_signature where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!s) throw new Error('Signature not found');
    const used = await sql`select name from marksheet_template where enterprise_id = ${u.enterpriseId} and exists (select 1 from jsonb_array_elements(elements) e where e->>'sig' = ${id})`;
    if (used.length) throw new Error(`“${s.name}” is placed on ${used.map((x) => x.name).join(', ')} – remove it from the layout first`);
    await sql`delete from marksheet_signature where id = ${id}`;
    return { msg: `Signature “${s.name}” deleted.` };
  });
}
