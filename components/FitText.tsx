'use client';
import { useLayoutEffect, useRef } from 'react';

/*
 * Makes text marked data-fit="shrink" (one line) or data-fit="wrap" (two lines) fit its box:
 * the letters are made smaller, step by step, only when the text is too long. Runs again when
 * the fonts finish loading, when the page is resized and whenever `deps` changes (the designer).
 */
function fitAll(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('[data-fit]').forEach((el) => {
    el.style.fontSize = '';
    const box = el.parentElement;
    // one line: too wide for the box; wrapped: taller than its row / box
    const tooBig = () => el.scrollWidth > el.clientWidth + 1 || (!!box && box.clientHeight > 0 && el.offsetHeight > box.clientHeight + 1);
    for (let s = 1; s > 0.4 && tooBig(); s -= 0.04) el.style.fontSize = `${(s - 0.04).toFixed(2)}em`;
  });
}

export function FitText({ deps }: { deps?: unknown }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = ref.current?.parentElement;
    if (!root) return;
    const run = () => fitAll(root);
    run();
    document.fonts?.ready.then(run);
    document.fonts?.addEventListener('loadingdone', run); // a web font arriving later changes the widths
    const ro = new ResizeObserver(run);
    ro.observe(root);
    return () => { ro.disconnect(); document.fonts?.removeEventListener('loadingdone', run); };
  }, [deps]);
  return <span ref={ref} hidden />;
}
