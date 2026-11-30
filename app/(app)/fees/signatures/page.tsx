import { requirePriv, can } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { sql } from '@/lib/db';
import { refOptions } from '@/lib/dt';
import { fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Field, Select, Badge, Empty, type SP } from '@/components/ui';
import { ConfirmButton, ShowFor } from '@/components/client';
import { SignaturePad } from '@/components/SignaturePad';
import { saveSignature, deleteSignature } from '../actions';

/** Digital signatures printed on fee receipts – per class (first choice) or per branch. */
export default async function Signatures({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_RECEIPT_SIGNATURE_PRV');
  const write = can(u, 'CD_RECEIPT_SIGNATURE_PRV', 'WRITE');
  const asOf = await getAsOf();
  const rows = await sql`select rs.id, rs.signer_name, rs.signer_title, rs.branch_id, rs.class_id, rs.last_updated_by, rs.last_update_date,
      (select name from branch_f b where b.id = rs.branch_id order by effective_start_date desc limit 1) branch_name,
      (select name from class_f c where c.id = rs.class_id order by effective_start_date desc limit 1) class_name
    from receipt_signature rs where rs.enterprise_id = ${u.enterpriseId} order by rs.class_id nulls first, branch_name, class_name`;
  const [branches, classes] = [await refOptions('branches', u.enterpriseId, asOf), await refOptions('classes', u.enterpriseId, asOf)];
  return (
    <div className="max-w-5xl">
      <PageHeader title="Receipt Signatures" subtitle="The signature printed on fee receipts. A receipt uses the student's class signature; classes without one use their branch's signature." />
      <Flash sp={await searchParams} />
      {write && (
        <form action={saveSignature} className="card mb-4 space-y-3">
          <h2 className="h2">Add / Replace Signature</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Level *"><select name="level" defaultValue="BRANCH" className="input"><option value="BRANCH">Branch</option><option value="CLASS">Class</option></select></Field>
            <div data-show-for-level="BRANCH"><Field label="Branch *"><Select name="branch_id" options={branches} required /></Field></div>
            <div data-show-for-level="CLASS"><Field label="Class *"><Select name="class_id" options={classes} required /></Field></div>
            <Field label="Signed by (name) *"><input name="signer_name" required className="input" placeholder="e.g. Murugan K" /></Field>
            <Field label="Title"><input name="signer_title" className="input" placeholder="Authorised signatory" /></Field>
          </div>
          <ShowFor select="level" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div><span className="label">Draw the signature</span><SignaturePad /></div>
            <Field label="… or upload a picture of it" help="PNG/JPG – a signature on white paper works; the empty margin is trimmed"><input type="file" name="image" accept="image/*" className="input" /></Field>
          </div>
          <button className="btn btn-primary">Save Signature</button>
          <p className="muted">Saving for a branch or class that already has a signature replaces it – every receipt of those students, old ones included, then shows the new one.</p>
        </form>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <div key={r.id} className="card text-center">
            <div className="mb-2">{r.class_id ? <Badge color="purple">Class: {r.class_name}</Badge> : <Badge color="blue">Branch: {r.branch_name}</Badge>}</div>
            <img src={`/api/signature/${r.id}`} alt={`Signature of ${r.signer_name}`} className="mx-auto h-20 max-w-full object-contain" />
            <div className="mt-1 font-semibold">{r.signer_name}</div><div className="text-xs text-slate-500">{r.signer_title || 'Authorised signatory'}</div>
            <div className="mt-1 text-[11px] text-slate-400">{r.last_updated_by} · {fmtDateTime(r.last_update_date)}</div>
            {write && <form action={deleteSignature.bind(null, String(r.id))} className="mt-2"><ConfirmButton className="btn btn-sm" message={`Delete the signature of ${r.signer_name}? Receipts then fall back to the branch signature (or none).`}>Delete</ConfirmButton></form>}
          </div>
        ))}
      </div>
      {!rows.length && <div className="card"><Empty>No signatures yet – receipts show an empty "Authorised signatory" line.</Empty></div>}
    </div>
  );
}
