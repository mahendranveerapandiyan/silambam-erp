'use client';
import { useEffect, useRef } from 'react';

/** Within its own form: shows the [data-show-when] blocks whose value list holds the value of the named select (hidden ones are disabled). */
export function ShowInForm({ select }: { select: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest('form');
    const el = form?.querySelector<HTMLSelectElement>(`select[name="${select}"]`);
    if (!form || !el) return;
    const apply = () => form.querySelectorAll<HTMLElement>('[data-show-when]').forEach((n) => {
      const on = (n.dataset.showWhen ?? '').split(',').includes(el.value);
      n.style.display = on ? '' : 'none';
      n.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea').forEach((i) => (i.disabled = !on));
    });
    apply();
    el.addEventListener('change', apply);
    return () => el.removeEventListener('change', apply);
  }, [select]);
  return <span ref={ref} hidden />;
}
