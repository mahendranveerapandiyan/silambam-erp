import type { Row } from '@/lib/db';
import { Back, Field } from '@/components/ui';
import { saveGuest } from './actions';

/** Add / change a guest participant (student of another school). */
export function GuestForm({ g, schools, genders, idTypes, back, school }: { g: Row | null; schools: Row[]; genders: { value: string; label: string }[]; idTypes: { value: string; label: string }[]; back: string; school?: string | null }) {
  return (
    <form action={saveGuest.bind(null, g ? String(g.id) : null)} className="card grid gap-3 sm:grid-cols-4" data-guest-form key={g ? `${g.id}-${g.v}` : 'new'}>
      <Back to={back} />
      <h2 className="h2 sm:col-span-4">{g ? `Edit ${g.full_name} (${g.guest_number})` : 'Add a guest participant'}</h2>
      <Field label="Full name *"><input name="full_name" required defaultValue={g?.full_name} className="input" /></Field>
      <Field label="School *"><select name="school_id" required defaultValue={g?.school_id ?? school ?? ''} className="input"><option value="">—</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}{s.place ? `, ${s.place}` : ''}</option>)}</select></Field>
      <Field label="Date of birth *"><input name="date_of_birth" type="date" required defaultValue={g?.date_of_birth ?? ''} className="input" /></Field>
      <Field label="Gender *"><select name="gender_code" required defaultValue={g?.gender_code ?? ''} className="input"><option value="">—</option>{genders.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
      <Field label="Identity type"><select name="id_type_code" defaultValue={g?.id_type_code ?? 'AADHAAR'} className="input"><option value="">—</option>{idTypes.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
      <Field label="Identity number" help="Aadhaar, birth certificate, school ID … – one record per number"><input name="id_number" defaultValue={g?.id_number ?? ''} className="input" /></Field>
      <Field label="Standard / class"><input name="standard" defaultValue={g?.standard ?? ''} className="input" placeholder="e.g. 5th Std" /></Field>
      <Field label="Weight (kg)"><input name="weight_kg" type="number" step="0.1" min={1} defaultValue={g?.weight_kg ?? ''} className="input" /></Field>
      <Field label="Height (cm)"><input name="height_cm" type="number" step="0.1" min={1} defaultValue={g?.height_cm ?? ''} className="input" /></Field>
      <Field label="Parent / contact name"><input name="contact_name" defaultValue={g?.contact_name ?? ''} className="input" /></Field>
      <Field label="Contact phone"><input name="phone" defaultValue={g?.phone ?? ''} className="input" /></Field>
      <Field label="Photo"><input type="file" name="photo" accept="image/*" className="input" /></Field>
      <Field label="Notes" className="sm:col-span-3"><input name="notes" defaultValue={g?.notes ?? ''} className="input" /></Field>
      {g && <Field label="Status"><select name="active_flag" defaultValue={g.active_flag} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>}
      {!g && <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-600 sm:col-span-4"><input type="checkbox" name="confirm_duplicate" value="Y" /> Save as a different person even if the same name, date of birth and school already exist</label>}
      <div className="sm:col-span-4"><button className="btn btn-primary">{g ? 'Save' : 'Add guest'}</button></div>
    </form>
  );
}
