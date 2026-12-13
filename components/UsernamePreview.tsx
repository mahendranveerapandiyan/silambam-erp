'use client';
import { useEffect, useState } from 'react';

const clean = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Shows the user name a new staff login will get (Configuration › User Name Rules). */
export function UsernamePreview({ method, separator }: { method: string; separator: string }) {
  const [v, setV] = useState({ first: '', last: '', email: '' });
  useEffect(() => {
    const get = (n: string) => document.querySelector<HTMLInputElement>(`[name="${n}"]`);
    const sync = () => setV({ first: get('first_name')?.value ?? '', last: get('last_name')?.value ?? '', email: get('email')?.value ?? '' });
    sync();
    const els = ['first_name', 'last_name', 'email'].map(get).filter(Boolean) as HTMLInputElement[];
    els.forEach((e) => e.addEventListener('input', sync));
    return () => els.forEach((e) => e.removeEventListener('input', sync));
  }, []);
  const text = method === 'STAFF_NUMBER' ? 'Same as the staff number'
    : method === 'EMAIL' ? (v.email.trim().toLowerCase() || 'Email id (fill in Email above)')
    : ([clean(v.first), clean(v.last)].filter(Boolean).join(separator) || 'first' + separator + 'last');
  return <input value={text} readOnly className="input bg-slate-50 font-mono" title="From Configuration › User Name Rules" />;
}

/**
 * Username box on Users › New User:
 *  - a staff / student number is linked: generated from User Name Rules (locked)
 *  - Parent role ticked: the parent's 10-digit mobile number (Parent Mobile, or the primary
 *    contact mobile of the first student given) – locked
 *  - otherwise typed
 */
export function UsernameField() {
  const [s, setS] = useState({ linked: false, parent: false, mobile: '' });
  useEffect(() => {
    const form = document.querySelector<HTMLInputElement>('[name="person_number"]')?.closest('form');
    if (!form) return;
    const sync = () => setS({
      linked: !!form.querySelector<HTMLInputElement>('[name="person_number"]')?.value.trim(),
      parent: !!form.querySelector<HTMLInputElement>('input[name="roles"][value="PARENT"]')?.checked,
      mobile: form.querySelector<HTMLInputElement>('[name="parent_mobile"]')?.value ?? '',
    });
    sync();
    form.addEventListener('input', sync); form.addEventListener('change', sync);
    return () => { form.removeEventListener('input', sync); form.removeEventListener('change', sync); };
  }, []);
  if (s.linked) return <input value="Set automatically from User Name Rules" readOnly className="input bg-slate-50 text-slate-500" />;
  if (s.parent) {
    let d = s.mobile.replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return <input value={d.length === 10 ? d : s.mobile.trim() ? 'Enter a 10-digit mobile number in Parent Mobile' : "The parent's mobile number (Parent Mobile, or the first student's primary contact)"} readOnly className={`input bg-slate-50 ${d.length === 10 ? 'font-mono' : 'text-slate-500'}`} data-parent-username />;
  }
  return <input name="username" required className="input lowercase" placeholder="Type the user name" autoComplete="off" />;
}
