'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { renderTemplate, type NField } from '@/lib/notificationCatalog';

/** Title / message editor: click a field to insert it where the cursor is; the preview uses sample values. */
export function NotificationEditor({ fields, title, body }: { fields: NField[]; title: string; body: string }) {
  const [t, setT] = useState(title);
  const [b, setB] = useState(body);
  const last = useRef<'t' | 'b'>('b');
  const tRef = useRef<HTMLInputElement>(null);
  const bRef = useRef<HTMLTextAreaElement>(null);
  const sample = Object.fromEntries(fields.map((f) => [f.key, f.sample]));
  const known = new Set(fields.map((f) => f.key));
  const unknown = [...new Set([...`${t} ${b}`.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !known.has(k)))];

  const caret = useRef<number | null>(null);
  // put the cursor right after the inserted field once the new text is on screen
  useLayoutEffect(() => {
    if (caret.current === null) return;
    const el = last.current === 't' ? tRef.current : bRef.current;
    el?.focus(); el?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  const insert = (key: string) => {
    const el = last.current === 't' ? tRef.current : bRef.current;
    if (!el) return;
    const cur = el.value; // what is in the box right now
    const tag = `{{${key}}}`;
    const s = el.selectionStart ?? cur.length, e = el.selectionEnd ?? cur.length;
    caret.current = s + tag.length;
    (last.current === 't' ? setT : setB)(cur.slice(0, s) + tag + cur.slice(e));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" data-notification-editor>
      <div className="space-y-3">
        <label className="block text-sm font-medium">Title *
          <input ref={tRef} name="title_tpl" required value={t} onChange={(e) => setT(e.target.value)} onFocus={() => (last.current = 't')} className="input mt-1" maxLength={300} /></label>
        <label className="block text-sm font-medium">Message
          <textarea ref={bRef} name="body_tpl" rows={4} value={b} onChange={(e) => setB(e.target.value)} onFocus={() => (last.current = 'b')} className="input mt-1" maxLength={2000} /></label>
        {unknown.length > 0 && <p className="text-sm text-amber-700">Unknown field(s): {unknown.map((k) => `{{${k}}}`).join(', ')} – they will print empty.</p>}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3" data-preview>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Preview (sample values)</div>
          <div className="font-semibold">{renderTemplate(t, sample) || '—'}</div>
          <div className="text-sm text-slate-700">{renderTemplate(b, sample)}</div>
        </div>
        <p className="text-xs text-slate-500">Tip: separate parts with “ · ” – a part whose fields are all empty is left out automatically (e.g. “ · at {'{{location}}'}” disappears when there is no place).</p>
      </div>
      <div className="card !p-3">
        <div className="mb-2 text-sm font-semibold">Fields <span className="font-normal text-slate-500">– click to insert</span></div>
        <div className="flex flex-wrap gap-1.5">
          {fields.map((f) => (
            <button key={f.key} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(f.key)} title={`e.g. ${f.sample}`} data-field={f.key}
              className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs hover:border-blue-400 hover:bg-blue-50">{f.label}</button>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">To remove a field, delete its {'{{…}}'} from the title or message.</p>
      </div>
    </div>
  );
}
