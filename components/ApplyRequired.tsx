'use client';
import { useEffect, useRef } from 'react';

/**
 * Hides the `hidden` fields and sets `required` on the named inputs of the surrounding form (or of `scope`, a CSS selector) and
 * adds * to their labels. Re-applied when the form changes, so inputs that appear later
 * (e.g. a section shown on demand) are covered too. `unless`: while that field has a value
 * (e.g. an existing person number), the marks are taken off again.
 */
export function ApplyRequired({ names, hidden = [], scope, unless }: { names: string[]; hidden?: string[]; scope?: string; unless?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root: ParentNode = (scope ? document.querySelector(scope) : ref.current?.closest('form')) ?? document;
    const apply = () => {
      // hidden fields: the box (its label) is not shown; the input stays in the form so its saved value is kept
      for (const n of hidden) {
        root.querySelectorAll<HTMLElement>(`[name="${n}"]`).forEach((el) => {
          if ((el as HTMLInputElement).type === 'hidden') return;
          (el as HTMLInputElement).required = false;
          const box = el.closest('label') ?? el;
          if (box.style.display !== 'none') { box.style.display = 'none'; box.dataset.ruleHidden = 'Y'; }
        });
      }
      const off = !!(unless && root.querySelector<HTMLInputElement>(`[name="${unless}"]`)?.value.trim());
      for (const n of names) {
        root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${n}"]`).forEach((el) => {
          if (el.type === 'hidden') return;
          const lab = el.closest('label')?.querySelector<HTMLElement>('.label');
          if (off) {
            if (el.dataset.ruleRequired === 'Y') { el.required = false; delete el.dataset.ruleRequired; if (lab?.textContent?.endsWith(' *')) lab.textContent = lab.textContent.slice(0, -2); }
            return;
          }
          if (el.dataset.ruleRequired === 'Y' || el.required) return;
          el.required = true;
          el.dataset.ruleRequired = 'Y';
          if (lab && !lab.textContent?.trim().endsWith('*')) lab.textContent = `${lab.textContent?.trim()} *`;
          else if (!lab && 'placeholder' in el && el.placeholder && !el.placeholder.endsWith('*')) el.placeholder = `${el.placeholder} *`;
        });
      }
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(root as Node, { childList: true, subtree: true });
    root.addEventListener('input', apply);
    return () => { obs.disconnect(); root.removeEventListener('input', apply); };
  }, [names, hidden, scope, unless]);
  return <span ref={ref} hidden data-apply-required={names.join(',')} data-apply-hidden={hidden.join(',')} />;
}
