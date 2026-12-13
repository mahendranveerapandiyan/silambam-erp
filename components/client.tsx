'use client';
import { useEffect, useRef, useState } from 'react';

/** Filters a child <select> by the value of a parent <select> (option data-parent). */
export function Cascade({ parent, child }: { parent: string; child: string }) {
  useEffect(() => {
    const p = document.querySelector<HTMLSelectElement>(`select[name="${parent}"]`);
    const c = document.querySelector<HTMLSelectElement>(`select[name="${child}"]`);
    if (!p || !c) return;
    const apply = (reset: boolean) => {
      for (const o of Array.from(c.options)) {
        if (!o.value) continue;
        const ok = !p.value || !o.dataset.parent || o.dataset.parent === p.value;
        o.hidden = !ok;
        o.disabled = !ok;
        if (!ok && o.selected && reset) c.value = '';
      }
    };
    apply(false);
    const h = () => apply(true);
    p.addEventListener('change', h);
    return () => p.removeEventListener('change', h);
  }, [parent, child]);
  return null;
}

/** Submits its form as soon as a field changes (filters, as-of date). */
export function AutoSubmit() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const h = () => form.requestSubmit();
    form.addEventListener('change', h);
    return () => form.removeEventListener('change', h);
  }, []);
  return <span ref={ref} hidden />;
}

export function ConfirmButton({ children, message, className = 'btn', name, value }: { children: React.ReactNode; message: string; className?: string; name?: string; value?: string }) {
  return (
    // a delete button inside an edit form must not be stopped by the form's mandatory fields
    <button type="submit" name={name} value={value} className={className} data-confirm={message} formNoValidate={name === '_del' || name === '_delete' ? true : undefined}>
      {children}
    </button>
  );
}

export function PrintButton() {
  return <button type="button" className="btn no-print" onClick={() => window.print()}>Print</button>;
}

/** Shows/hides elements depending on a select value: rows with data-show-for="A,B". */
export function ShowFor({ select }: { select: string }) {
  useEffect(() => {
    const el = document.querySelector<HTMLSelectElement>(`select[name="${select}"]`);
    if (!el) return;
    const apply = () => {
      document.querySelectorAll<HTMLElement>(`[data-show-for-${select}]`).forEach((n) => {
        const list = (n.getAttribute(`data-show-for-${select}`) || '').split(',');
        const show = list.includes(el.value);
        n.style.display = show ? '' : 'none';
        // hidden inputs are disabled so they are neither validated nor submitted
        n.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea').forEach((i) => (i.disabled = !show));
      });
    };
    apply();
    el.addEventListener('change', apply);
    return () => el.removeEventListener('change', apply);
  }, [select]);
  return null;
}

export function CheckAll({ name }: { name: string }) {
  const [on, setOn] = useState(false);
  return (
    <input type="checkbox" checked={on} title="Select all"
      onChange={(e) => {
        setOn(e.target.checked);
        document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]:not(:disabled)`).forEach((c) => (c.checked = e.target.checked));
      }} />
  );
}

/**
 * Keeps the Effective Date in step with the Change Mode select of the same form:
 * Correct → the start date of the active version; Update → today's date.
 * Other date-aware fields follow, because input/change events are fired.
 */
export function ModeDate({ correctDate, updateDate, mode = 'mode', date = 'effective_date' }: { correctDate: string | null; updateDate: string; mode?: string; date?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest('form');
    const sel = form?.querySelector<HTMLSelectElement>(`select[name="${mode}"]`);
    const inp = form?.querySelector<HTMLInputElement>(`input[name="${date}"]`);
    if (!sel || !inp) return;
    const apply = () => {
      const v = sel.value === 'CORRECT' ? correctDate : updateDate;
      if (!v || inp.value === v) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inp, v);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    };
    sel.addEventListener('change', apply);
    return () => sel.removeEventListener('change', apply);
  }, [correctDate, updateDate, mode, date]);
  return <span ref={ref} hidden />;
}

/** Read-only box that shows the live value of another field of the page (e.g. Exam Code = Exam Name). */
export function MirrorInput({ source, initial = '', label }: { source: string; initial?: string; label?: string }) {
  const [v, setV] = useState(initial);
  useEffect(() => {
    const el = document.querySelector<HTMLInputElement>(`[name="${source}"]`);
    if (!el) return;
    const f = () => setV(el.value);
    f();
    el.addEventListener('input', f);
    el.form?.addEventListener('reset', () => setTimeout(f));
    return () => el.removeEventListener('input', f);
  }, [source]);
  return <input value={v} readOnly tabIndex={-1} className="input bg-slate-50" aria-label={label} />;
}

/**
 * Exam subjects: choosing a subject fills its mapped Subject Type (and, for a new
 * line, its default maximum and pass marks) in the same form.
 */
export function SubjectDefaults({ subjects, fillMarks }: { subjects: Record<string, { type: string | null; max: number | null; pass: number | null }>; fillMarks: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest('form');
    const sel = form?.querySelector<HTMLSelectElement>('select[name="subject_id"]');
    if (!form || !sel) return;
    const set = (name: string, v: string | number | null) => {
      const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
      if (el && v !== null && v !== undefined) { el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); }
    };
    const apply = () => {
      const d = subjects[sel.value];
      if (!d) return;
      set('subject_type_code', d.type);
      if (fillMarks) { set('max_marks', d.max); set('pass_marks', d.pass); }
    };
    sel.addEventListener('change', apply);
    return () => sel.removeEventListener('change', apply);
  }, [subjects, fillMarks]);
  return <span ref={ref} hidden />;
}
