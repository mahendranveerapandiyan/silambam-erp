'use client';
import { useEffect, useRef, useState } from 'react';

/** "Tick all" box for the checkboxes named `name` in the same form, plus a live count on the submit button. */
export function SelectAll({ name }: { name: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const sync = () => {
      const boxes = [...form.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`)];
      const n = boxes.filter((b) => b.checked).length;
      if (ref.current) { ref.current.checked = n > 0 && n === boxes.length; ref.current.indeterminate = n > 0 && n < boxes.length; }
      form.querySelectorAll<HTMLElement>('[data-selected-count]').forEach((el) => (el.textContent = String(n)));
      form.querySelectorAll<HTMLButtonElement>('[data-needs-selection]').forEach((b) => (b.disabled = n === 0));
    };
    sync();
    form.addEventListener('change', sync);
    return () => form.removeEventListener('change', sync);
  }, [name]);
  const [, force] = useState(0);
  return <input ref={ref} type="checkbox" aria-label="Tick all on this page" onChange={(e) => {
    ref.current?.closest('form')?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((b) => (b.checked = e.target.checked));
    ref.current?.closest('form')?.dispatchEvent(new Event('change')); force((x) => x + 1);
  }} />;
}
