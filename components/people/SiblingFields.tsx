'use client';
import { useEffect, useRef, useState } from 'react';

type Opt = { value: string; label: string };
type Parent = { relationship_code: string; name: string; phone: string | null; email: string | null; occupation: string | null; primary_flag: string };
type Found = { person_id: string; person_number: string; assignment_number: string; name: string; date_of_birth: string | null; class_name: string | null; status_code: string | null; parents: Parent[]; parent_login: string | null };
type Row = Record<string, any>;

const age = (dob: string | null | undefined) => {
  if (!dob) return '';
  const t = new Date(), d = new Date(`${dob}T00:00:00`);
  let a = t.getFullYear() - d.getFullYear();
  if (t.getMonth() < d.getMonth() || (t.getMonth() === d.getMonth() && t.getDate() < d.getDate())) a--;
  return a >= 0 ? String(a) : '';
};
const fmt = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-') : '—');
const L = ({ t, children, className = '' }: { t: string; children: React.ReactNode; className?: string }) => <label className={`block ${className}`}><span className="label">{t}</span>{children}</label>;

/** Sets a form field's value as if typed, so other widgets listening to it update. */
function setField(form: HTMLFormElement, name: string, value: string) {
  const el = form.querySelector<HTMLInputElement>(`[name="${name}"]`);
  if (!el) return;
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function OtherRow({ r, n, genders, onRemove }: { r: Row; n: number; genders: Opt[]; onRemove: () => void }) {
  const [dob, setDob] = useState<string>(r.date_of_birth ?? '');
  return (
    <div className="grid gap-2 rounded-md border border-slate-200 p-2 sm:grid-cols-12" data-sibling-row>
      <L t="Name *" className="sm:col-span-3"><input name="sb_name" defaultValue={r.name ?? ''} className="input" aria-label={`Sibling ${n} name`} /></L>
      <L t="Gender" className="sm:col-span-2"><select name="sb_gender" defaultValue={r.gender_code ?? ''} className="input"><option value="">—</option>{genders.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</select></L>
      <L t="Date of Birth" className="sm:col-span-2"><input type="date" name="sb_dob" value={dob} onChange={(e) => setDob(e.target.value)} className="input" /></L>
      <L t="Age" className="sm:col-span-1"><input value={age(dob)} readOnly className="input bg-slate-50" data-sibling-age aria-label={`Sibling ${n} age`} /></L>
      <L t="School Name" className="sm:col-span-2"><input name="sb_school" defaultValue={r.school_name ?? ''} className="input" /></L>
      <L t="Standard" className="sm:col-span-1"><input name="sb_standard" defaultValue={r.standard ?? ''} className="input" placeholder="e.g. 5th" /></L>
      <div className="flex items-end sm:col-span-1"><button type="button" className="btn btn-sm" aria-label="Remove sibling" onClick={onRemove}>✕</button></div>
    </div>
  );
}

/**
 * Siblings: "Has siblings?" → "Already studying with us?" → search a student (their details are
 * mapped, and on the admission form the parents and the parent login are taken from them) or
 * enter the sibling (name, gender, date of birth with the age worked out, school, standard).
 */
export function SiblingFields({ rows = [], genders, fillParents = false }: { rows?: Row[]; genders: Opt[]; fillParents?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const linked0 = rows.filter((r) => r.sibling_person_id).map((r) => ({ person_id: String(r.sibling_person_id), person_number: '', assignment_number: r.assignment_number, name: r.name, date_of_birth: r.date_of_birth, class_name: r.class_name, status_code: r.status_code, parents: [], parent_login: null } as Found));
  const others0 = rows.filter((r) => !r.sibling_person_id).map((r) => ({ ...r, k: String(r.id) }));
  const [has, setHas] = useState<'' | 'Y' | 'N'>(rows.length ? 'Y' : '');
  const [withUs, setWithUs] = useState<'' | 'Y' | 'N'>(rows.length ? (linked0.length ? 'Y' : 'N') : '');
  const [linked, setLinked] = useState<Found[]>(linked0);
  const [others, setOthers] = useState<Row[]>(others0);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await fetch(`/api/student-lookup?q=${encodeURIComponent(q.trim())}`); setFound(r.ok ? await r.json() : []); } finally { setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // not studying with us: start with one row to fill in
  useEffect(() => { if (has === 'Y' && withUs === 'N' && !others.length) setOthers([{ k: `n${Date.now()}` }]); }, [has, withUs]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (s: Found) => {
    setQ(''); setFound([]);
    if (linked.some((x) => x.person_id === s.person_id)) return;
    setLinked([...linked, s]);
    const form = ref.current?.closest('form');
    if (!fillParents || !form) return;
    const done: string[] = [];
    for (const p of s.parents) {
      const rel = String(p.relationship_code).toLowerCase();
      if (!['father', 'mother', 'guardian'].includes(rel)) continue;
      setField(form, `${rel}_name`, p.name ?? ''); setField(form, `${rel}_phone`, p.phone ?? ''); setField(form, `${rel}_email`, p.email ?? ''); setField(form, `${rel}_occupation`, p.occupation ?? '');
      if (p.primary_flag === 'Y') { const radio = form.querySelector<HTMLInputElement>(`input[name="primary_contact"][value="${p.relationship_code}"]`); if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); } }
      done.push(p.relationship_code === 'FATHER' ? 'father' : p.relationship_code === 'MOTHER' ? 'mother' : 'guardian');
    }
    setNote(done.length ? `Parent details (${done.join(', ')}) were filled in from ${s.name}. Check them below.` : `${s.name} has no parent details on record – enter them below.`);
    window.dispatchEvent(new CustomEvent('sibling-login', { detail: s.parent_login }));
  };
  const unpick = (id: string) => {
    const left = linked.filter((x) => x.person_id !== id);
    setLinked(left);
    window.dispatchEvent(new CustomEvent('sibling-login', { detail: left.find((x) => x.parent_login)?.parent_login ?? null }));
  };

  return (
    <div ref={ref} className="space-y-3" data-siblings>
      <input type="hidden" name="sb_has" value={has} />
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span className="font-medium">Does the student have brothers or sisters?</span>
        <label className="flex items-center gap-1"><input type="radio" name="sb_q1" checked={has === 'Y'} onChange={() => setHas('Y')} /> Yes</label>
        <label className="flex items-center gap-1"><input type="radio" name="sb_q1" checked={has === 'N'} onChange={() => setHas('N')} /> No</label>
      </div>
      {has === 'Y' && (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <span className="font-medium">Is any of them already studying with us?</span>
          <label className="flex items-center gap-1"><input type="radio" name="sb_q2" checked={withUs === 'Y'} onChange={() => setWithUs('Y')} /> Yes</label>
          <label className="flex items-center gap-1"><input type="radio" name="sb_q2" checked={withUs === 'N'} onChange={() => setWithUs('N')} /> No</label>
        </div>
      )}
      {has === 'Y' && withUs === 'Y' && (
        <div className="space-y-2">
          <div className="relative max-w-xl">
            <input value={q} onChange={(e) => setQ(e.target.value)} className="input" placeholder="Search by student no., person no., name or parent's mobile" aria-label="Search sibling" data-sibling-search />
            {(found.length > 0 || busy) && (
              <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-slate-200 bg-white shadow-lg" data-sibling-results>
                {busy && !found.length && <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>}
                {found.map((s) => (
                  <li key={s.person_id}><button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-sky-50" onClick={() => pick(s)}>
                    <b>{s.name}</b> · {s.assignment_number} <span className="text-slate-500">· {s.person_number} · {s.class_name ?? '—'}{s.status_code === 'INACTIVE' ? ' · left' : ''}</span>
                  </button></li>))}
              </ul>
            )}
            {q.trim().length >= 2 && !busy && !found.length && <p className="mt-1 text-xs text-slate-500">No student found.</p>}
          </div>
          {note && <div className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm" data-sibling-note>{note}</div>}
          {linked.map((s) => (
            <div key={s.person_id} className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-2 text-sm" data-sibling-linked>
              <input type="hidden" name="sb_link" value={s.person_id} />
              <span><span className="label">Name</span><b>{s.name}</b></span>
              <span><span className="label">Student No.</span>{s.assignment_number ?? '—'}</span>
              <span><span className="label">Class</span>{s.class_name ?? '—'}{s.status_code === 'INACTIVE' && ' (left)'}</span>
              <span><span className="label">Date of Birth</span>{fmt(s.date_of_birth)}</span>
              <span><span className="label">Age</span>{age(s.date_of_birth) || '—'}</span>
              <span className="text-slate-600"><span className="label">School</span>Studying with us</span>
              <button type="button" className="btn btn-sm ml-auto" aria-label="Remove sibling" onClick={() => unpick(s.person_id)}>✕</button>
            </div>
          ))}
        </div>
      )}
      {has === 'Y' && withUs !== '' && (
        <div className="space-y-2">
          {withUs === 'Y' && others.length > 0 && <div className="text-sm font-medium">Siblings studying elsewhere</div>}
          {others.map((r, i) => <OtherRow key={r.k} r={r} n={i + 1} genders={genders} onRemove={() => setOthers(others.filter((x) => x.k !== r.k))} />)}
          <button type="button" className="btn btn-sm" onClick={() => setOthers([...others, { k: `n${Date.now()}` }])}>{withUs === 'Y' ? '+ Add a sibling studying elsewhere' : '+ Add sibling'}</button>
        </div>
      )}
    </div>
  );
}

/** Portal login on the admission form: user name = the primary contact's mobile, or the sibling's parent login. */
export function ParentLogin() {
  const ref = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState('');
  const [sibling, setSibling] = useState<string | null>(null);
  const [on, setOn] = useState(true);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const read = () => {
      const rel = form.querySelector<HTMLInputElement>('input[name="primary_contact"]:checked')?.value?.toLowerCase() ?? 'father';
      setPhone(form.querySelector<HTMLInputElement>(`[name="${rel}_phone"]`)?.value ?? '');
    };
    read();
    form.addEventListener('input', read); form.addEventListener('change', read);
    const sib = (e: Event) => setSibling((e as CustomEvent).detail ?? null);
    window.addEventListener('sibling-login', sib);
    return () => { form.removeEventListener('input', read); form.removeEventListener('change', read); window.removeEventListener('sibling-login', sib); };
  }, []);
  let d = phone.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  const user = d.length === 10 ? d : null;
  return (
    <div ref={ref} className="space-y-3" data-parent-login>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="parent_login" value="Y" checked={on} onChange={(e) => setOn(e.target.checked)} /> Create the parent login</label>
      {on && (sibling
        ? <p className="text-sm" data-login-user>This child is added to the existing parent login <b>{sibling}</b> (the sibling&apos;s). The password does not change.</p>
        : <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="label">User Name</span><input value={user ?? ''} readOnly placeholder="the primary contact's mobile number" className="input bg-slate-50" data-login-user aria-label="Parent user name" />
              <span className="mt-0.5 block text-xs text-slate-500">{user ? 'The primary contact’s mobile number. If this number already has a parent login, the child is added to it.' : 'Enter a 10-digit mobile number for the primary contact.'}</span></label>
            <label className="block"><span className="label">Temporary Password</span><input name="parent_password" type="password" className="input" autoComplete="new-password" placeholder="Leave empty to generate one" />
              <span className="mt-0.5 block text-xs text-slate-500">Shown after saving. The parent changes it at the first login.</span></label>
          </div>)}
    </div>
  );
}
