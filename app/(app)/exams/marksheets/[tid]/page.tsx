import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { layoutOf, templateFieldOptions, fontOptions, signaturesFor } from '@/lib/marksheets';
import { PageHeader, Flash, Back, Field, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { MarksheetDesigner } from '@/components/MarksheetDesigner';
import { saveMarksheetTemplate, copyMarksheetTemplate, deleteMarksheetTemplate, uploadMarksheetFont, deleteMarksheetFont } from '../../marksheetActions';

/** One marksheet template: its details, numbering and the layout designer. */
export default async function MarksheetTemplate({ params, searchParams }: { params: Promise<{ tid: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV');
  const { tid } = await params;
  const [t] = await sql`select id, name, description, bg_width, bg_height, elements, font, serial_prefix, serial_next, serial_pad, default_flag, active_flag, last_updated_by, last_update_date,
      extract(epoch from last_update_date)::bigint v, (select count(*) from marksheet_issue i where i.template_id = marksheet_template.id)::int printed
    from marksheet_template where id = ${tid} and enterprise_id = ${u.enterpriseId}`;
  if (!t) notFound();
  const back = `/exams/marksheets/${tid}`;
  const [extra, fonts, sigs] = await Promise.all([templateFieldOptions(u.enterpriseId), fontOptions(u.enterpriseId), signaturesFor(u.enterpriseId)]);
  const own = fonts.filter((f) => f.url);
  const sample = `${t.serial_prefix ?? ''}${String(t.serial_next).padStart(t.serial_pad, '0')}`;
  return (
    <div className="max-w-7xl">
      <PageHeader title={t.name} subtitle={<>Marksheet template · {t.bg_width} × {t.bg_height} px ({t.bg_width > t.bg_height ? 'landscape' : 'portrait'}) · {t.printed} printed · last saved {fmtDateTime(t.last_update_date)} by {t.last_updated_by}</>}
        actions={<>
          <Link href={`/print/marksheet-template/${tid}`} target="_blank" className="btn">Test print</Link>
          <form action={copyMarksheetTemplate.bind(null, tid)}><Back to={back} /><button className="btn">Copy</button></form>
          <form action={deleteMarksheetTemplate.bind(null, tid)}><Back to={back} /><ConfirmButton className="btn text-red-700" message={`Delete the template ${t.name}? Marksheet numbers already given are kept.`}>Delete</ConfirmButton></form>
          <Link href="/exams/marksheets" className="btn">All templates</Link>
        </>} />
      <Flash sp={await searchParams} />

      <form action={saveMarksheetTemplate.bind(null, tid)} className="card mb-4" data-layout-form key={`layout-${t.v}`}>
        <Back to={back} />
        <input type="hidden" name="_part" value="layout" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Layout</h2>
          <button className="btn btn-primary">Save layout</button>
        </div>
        {!sigs.length && <p className="mb-2 text-xs text-slate-500">Digital signature (optional): add one under <Link href="/exams/marksheets#signatures" className="link">Marksheet Templates › Digital signatures</Link>, then place it here with “+ Signature”.</p>}
        <MarksheetDesigner bgUrl={`/api/marksheet-bg/${tid}?v=${t.v}`} bgW={t.bg_width} bgH={t.bg_height} initial={layoutOf(t)} extraFields={extra} fonts={fonts} initialFont={t.font} signatures={sigs.map((x) => ({ id: String(x.id), label: [x.name, x.title].filter(Boolean).join(' – ') }))} />
        <div className="mt-3 flex justify-end"><button className="btn btn-primary">Save layout</button></div>
      </form>

      <form action={saveMarksheetTemplate.bind(null, tid)} className="card grid gap-3 sm:grid-cols-4" key={`details-${t.v}`}>
        <Back to={back} />
        <h2 className="font-semibold sm:col-span-4">Details &amp; numbering</h2>
        <Field label="Template name *"><input name="name" required defaultValue={t.name} className="input" /></Field>
        <Field label="Description" className="sm:col-span-3"><input name="description" defaultValue={t.description ?? ''} className="input" /></Field>
        <Field label="Marksheet no. prefix"><input name="serial_prefix" defaultValue={t.serial_prefix ?? ''} className="input" /></Field>
        <Field label="Digits"><input name="serial_pad" type="number" min={1} max={10} defaultValue={t.serial_pad} className="input" /></Field>
        <Field label="Next number" help={`The next new marksheet will be ${sample}. Reprints keep their number.`}><input name="serial_next" type="number" min={1} defaultValue={t.serial_next} className="input" /></Field>
        <Field label="Status">
          <select name="active_flag" defaultValue={t.active_flag} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select>
        </Field>
        <Field label="Replace the design (optional)" className="sm:col-span-3" help="Upload a new image of the same shape to keep the positions; a different shape will need the boxes moved.">
          <input type="file" name="background" accept="image/png,image/jpeg,image/webp" className="input" />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="default_flag" value="Y" defaultChecked={t.default_flag === 'Y'} /> Default template</label>
        <div className="sm:col-span-4"><button className="btn btn-primary">Save details</button></div>
      </form>

      <div className="card mt-4" data-fonts>
        <h2 className="mb-1 font-semibold">Your own fonts</h2>
        <p className="mb-3 text-sm text-slate-500">The font lists already include common English and Tamil fonts. To use your school&apos;s own font, upload its file (.ttf, .otf, .woff or .woff2) – it can then be picked in every template.</p>
        {own.length > 0 && <ul className="mb-3 divide-y divide-slate-100 text-sm">{own.map((f) => (
          <li key={f.key} className="flex items-center justify-between py-1.5"><span style={{ fontFamily: f.family, fontSize: 16 }}>{f.label.replace(' (uploaded)', '')} – Aa Bb 123 அ ஆ</span>
            <form action={deleteMarksheetFont.bind(null, f.key.slice(7))}><Back to={back} /><ConfirmButton className="text-red-600 hover:underline" message={`Delete the font ${f.label}?`}>Delete</ConfirmButton></form></li>
        ))}</ul>}
        <form action={uploadMarksheetFont} className="grid gap-3 sm:grid-cols-4">
          <Back to={back} />
          <Field label="Font file *" className="sm:col-span-2"><input type="file" name="font_file" required accept=".ttf,.otf,.woff,.woff2" className="input" /></Field>
          <Field label="Name (optional)"><input name="font_name" className="input" placeholder="from the file name" /></Field>
          <div className="self-end"><button className="btn">Upload font</button></div>
        </form>
        {own.length > 0 && <style dangerouslySetInnerHTML={{ __html: own.map((f) => `@font-face { font-family: '${f.family.match(/'([^']+)'/)?.[1]}'; src: url('${f.url}'); }`).join('\n') }} />}
      </div>
    </div>
  );
}
