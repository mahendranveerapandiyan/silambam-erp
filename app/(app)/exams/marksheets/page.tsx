import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { PageHeader, Flash, Back, Field, Badge, Empty, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { SignaturePad } from '@/components/SignaturePad';
import { signaturesFor } from '@/lib/marksheets';
import { createMarksheetTemplate, saveMarksheetSignature, deleteMarksheetSignature } from '../marksheetActions';

/** Marksheet templates: upload the printed marksheet design, then place the student's details on it. */
export default async function MarksheetTemplates({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV');
  const rows = await sql`select t.id, t.name, t.description, t.default_flag, t.active_flag, t.bg_width, t.bg_height, extract(epoch from t.last_update_date)::bigint v,
      jsonb_array_length(t.elements) items, (select count(*) from marksheet_issue i where i.template_id = t.id)::int printed
    from marksheet_template t where t.enterprise_id = ${u.enterpriseId} order by t.default_flag desc, t.name`;
  const sigs = await signaturesFor(u.enterpriseId);
  return (
    <div className="max-w-6xl">
      <PageHeader title="Marksheet Templates" subtitle="Upload the design of your printed marksheet and place the student's name, registration no., level, photo, subject marks, totals and result on it. Keep as many templates as you need; pick one when printing an exam's marksheets." />
      <Flash sp={await searchParams} />
      {rows.length ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map((t) => (
            <Link key={t.id} href={`/exams/marksheets/${t.id}`} className="card !p-3 hover:shadow-md" data-template>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/marksheet-bg/${t.id}?v=${t.v}`} alt="" className="mb-2 w-full rounded border border-slate-200" style={{ aspectRatio: `${t.bg_width} / ${t.bg_height}`, objectFit: 'cover' }} />
              <div className="font-medium">{t.name} {t.default_flag === 'Y' && <Badge color="green">Default</Badge>} {t.active_flag !== 'Y' && <Badge color="gray">Inactive</Badge>}</div>
              {t.description && <div className="text-xs text-slate-500">{t.description}</div>}
              <div className="mt-1 text-xs text-slate-500">{t.items} item(s) placed · {t.printed} marksheet(s) printed</div>
            </Link>
          ))}
        </div>
      ) : <div className="card mb-6"><Empty>No marksheet templates yet – upload your first design below.</Empty></div>}
      <form action={createMarksheetTemplate} className="card grid gap-3 sm:grid-cols-3">
        <Back to="/exams/marksheets" />
        <h2 className="font-semibold sm:col-span-3">New template</h2>
        <Field label="Template name *"><input name="name" required className="input" placeholder="e.g. Grade Exam Mark Sheet" /></Field>
        <Field label="Description" className="sm:col-span-2"><input name="description" className="input" /></Field>
        <Field label="Marksheet design (image) *" className="sm:col-span-3" help="A PNG or JPG of the blank marksheet – portrait or landscape, ideally A4 at 150–300 dpi. A PDF design? Export the page as PNG / JPG first.">
          <input type="file" name="background" accept="image/png,image/jpeg,image/webp" required className="input" />
        </Field>
        <Field label="Marksheet no. prefix" help="Printed before the running number, e.g. LST/2026/"><input name="serial_prefix" className="input" placeholder="e.g. MS-" /></Field>
        <Field label="Digits"><input name="serial_pad" type="number" min={1} max={10} defaultValue={4} className="input" /></Field>
        <Field label="First number"><input name="serial_next" type="number" min={1} defaultValue={1} className="input" /></Field>
        <div><button className="btn btn-primary">Upload &amp; place fields</button></div>
      </form>

      <div id="signatures" className="card mt-6" data-signatures>
        <h2 className="font-semibold">Digital signatures <span className="font-normal text-slate-500">(optional)</span></h2>
        <p className="mb-3 text-sm text-slate-500">Signatures that can be placed on any template, e.g. the Director of Examination. Only templates where you place one print it, and it can be left out each time you print.</p>
        {sigs.length > 0 && <div className="mb-4 grid gap-3 sm:grid-cols-3">{sigs.map((x) => (
          <details key={x.id} className="rounded border border-slate-200 p-3">
            <summary className="cursor-pointer list-none">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/marksheet-signature/${x.id}?v=${x.v}`} alt="" className="h-16 w-full object-contain" style={{ background: 'repeating-conic-gradient(#f1f5f9 0 25%, #fff 0 50%) 0 0 / 12px 12px' }} />
              <div className="mt-1 text-sm font-medium">{x.name}</div>{x.title && <div className="text-xs text-slate-500">{x.title}</div>}
              <div className="text-xs text-blue-700">Change</div>
            </summary>
            <form action={saveMarksheetSignature.bind(null, String(x.id))} className="mt-2 space-y-2">
              <Back to="/exams/marksheets#signatures" />
              <Field label="Name *"><input name="name" required defaultValue={x.name} className="input" /></Field>
              <Field label="Title"><input name="title" defaultValue={x.title ?? ''} className="input" /></Field>
              <div><span className="label">New signature (optional)</span><SignaturePad /></div>
              <Field label="… or upload a picture"><input type="file" name="image" accept="image/*" className="input" /></Field>
              <button className="btn btn-primary">Save</button>
            </form>
            <form action={deleteMarksheetSignature.bind(null, String(x.id))} className="mt-2"><Back to="/exams/marksheets#signatures" /><ConfirmButton className="text-sm text-red-600 hover:underline" message={`Delete the signature of ${x.name}?`}>Delete</ConfirmButton></form>
          </details>
        ))}</div>}
        <form action={saveMarksheetSignature.bind(null, null)} className="grid gap-3 sm:grid-cols-2" data-new-signature>
          <Back to="/exams/marksheets#signatures" />
          <Field label="Whose signature *"><input name="name" required className="input" placeholder="e.g. Director of Examination" /></Field>
          <Field label="Title (for your reference)"><input name="title" className="input" placeholder="e.g. Lingam Silambam Training School" /></Field>
          <div><span className="label">Draw the signature</span><SignaturePad /></div>
          <Field label="… or upload a picture of it" help="A signature on white paper works – the paper is made transparent and the margin trimmed."><input type="file" name="image" accept="image/*" className="input" /></Field>
          <div><button className="btn">Add signature</button></div>
        </form>
      </div>
    </div>
  );
}
