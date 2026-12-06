'use client';
import { useEffect } from 'react';

/** Closes an open <details> pop-up (e.g. the notification bell) on a click outside it or on Escape. */
export function CloseOnOutside({ selector }: { selector: string }) {
  useEffect(() => {
    const close = (e: Event) => {
      document.querySelectorAll<HTMLDetailsElement>(selector).forEach((d) => {
        if (!d.open) return;
        if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false;
      });
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [selector]);
  return null;
}
