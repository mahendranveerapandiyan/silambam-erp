'use client';
import { useEffect, useRef, useState } from 'react';
import { FIELDS, FITS, TABLE_COLS, SAMPLE, newId, type Element, type TableCol, type Align, type MarksheetData, type FontOpt, type Fit } from '@/lib/marksheetLayout';
import { ElementBody, FontLoader, boxStyle, pageWidthPt } from './MarksheetPage';
import { FitText } from './FitText';

/*
 * Drag the student's details, the photo and the subject table onto the uploaded design.
 * Click a box to select it; drag to move, drag its corner to resize, arrow keys nudge it
 * (Shift = bigger steps). The layout is posted as JSON in the hidden "elements" input.
 */

type Opt = { key: string; label: string; sample: string };
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function N({ v, on, step = 0.1, min = 0, max = 100 }: { v: number | undefined; on: (n: number) => void; step?: number; min?: number; max?: number }) {
  return <input type="number" className="input !py-1" step={step} min={min} max={max} value={v ?? ''} onChange={(ev) => on(r2(Number(ev.target.value)))} />;
}

export function MarksheetDesigner({ bgUrl, bgW, bgH, initial, extraFields = [], fonts, initialFont, signatures = [] }: { bgUrl: string; bgW: number; bgH: number; initial: Element[]; extraFields?: Opt[]; fonts: FontOpt[]; initialFont: string; signatures?: { id: string; label: string }[] }) {
  const [els, setEls] = useState<Element[]>(initial);
  const [def, setDef] = useState(initialFont);
  const fctx = { fonts, def };
  const [sel, setSel] = useState<string | null>(null);
  const [sample, setSample] = useState(true);
  const page = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: 'move' | 'size'; sx: number; sy: number; e: Element } | null>(null);
  const opts: Opt[] = [...FIELDS, ...extraFields];
  const widthPt = pageWidthPt(bgW, bgH);
  const data: MarksheetData = sample
    ? { ...SAMPLE, values: { ...SAMPLE.values, ...Object.fromEntries(extraFields.map((f) => [f.key, f.sample])) } }
    : { values: Object.fromEntries(opts.map((o) => [o.key, `‹${o.label}›`])), photoUrl: null, rows: [0, 1, 2].map(() => Object.fromEntries(TABLE_COLS.map((c) => [c.key, c.label]))) };
  const cur = els.find((e) => e.id === sel) ?? null;
  const set = (id: string, patch: Partial<Element>) => setEls((xs) => xs.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (!sel || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete'].includes(ev.key)) return;
      const t = ev.target as HTMLElement;
      if (t.closest('input, textarea, select')) return;
      ev.preventDefault();
      if (ev.key === 'Delete') { setEls((xs) => xs.filter((e) => e.id !== sel)); setSel(null); return; }
      const st = ev.shiftKey ? 1 : 0.1;
      setEls((xs) => xs.map((e) => e.id !== sel ? e : {
        ...e,
        x: r2(clamp(e.x + (ev.key === 'ArrowLeft' ? -st : ev.key === 'ArrowRight' ? st : 0), 0, 100)),
        y: r2(clamp(e.y + (ev.key === 'ArrowUp' ? -st : ev.key === 'ArrowDown' ? st : 0), 0, 100)),
      }));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [sel]);

  const down = (ev: React.PointerEvent, e: Element, mode: 'move' | 'size') => {
    ev.stopPropagation(); ev.preventDefault();
    (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    setSel(e.id);
    drag.current = { id: e.id, mode, sx: ev.clientX, sy: ev.clientY, e };
  };
  const move = (ev: React.PointerEvent) => {
    const d = drag.current; const box = page.current?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = ((ev.clientX - d.sx) / box.width) * 100, dy = ((ev.clientY - d.sy) / box.height) * 100;
    if (d.mode === 'move') set(d.id, { x: r2(clamp(d.e.x + dx, 0, 100 - Math.min(d.e.w, 99))), y: r2(clamp(d.e.y + dy, 0, 99)) });
    else set(d.id, { w: r2(clamp(d.e.w + dx, 1, 100 - d.e.x)), ...(d.e.h !== undefined ? { h: r2(clamp(d.e.h + dy, 1, 100 - d.e.y)) } : {}) });
  };
  const up = () => { drag.current = null; };

  const add = (kind: Element['kind']) => {
    const base = { id: newId(), x: 35, y: 45 };
    const e: Element = kind === 'field' ? { ...base, kind, key: 'candidate_name', w: 30, size: 11, bold: true, align: 'left' }
      : kind === 'text' ? { ...base, kind, text: 'Text', w: 30, size: 10, align: 'left' }
      : kind === 'photo' ? { ...base, kind, w: 15, h: 13 }
      : kind === 'signature' ? { ...base, kind, x: 62, y: 86, w: 22, h: 5, sig: signatures[0]?.id }
      : { ...base, kind, x: 10, y: 45, w: 80, h: 25, rowH: 3.2, size: 10.5, cols: [{ key: 'subject', x: 2, w: 46, align: 'left' }, { key: 'max', x: 49, w: 12.5, align: 'center' }, { key: 'pass', x: 61.5, w: 12.5, align: 'center' }, { key: 'marks', x: 74, w: 13, align: 'center' }, { key: 'grade', x: 87, w: 13, align: 'center' }] };
    setEls((xs) => [...xs, e]); setSel(e.id);
  };
  const label = (e: Element) => e.kind === 'field' ? (opts.find((o) => o.key === e.key)?.label ?? e.key) : e.kind === 'text' ? `Text: ${(e.text ?? '').slice(0, 24)}` : e.kind === 'photo' ? 'Photo' : e.kind === 'signature' ? `Signature: ${signatures.find((x) => x.id === e.sig)?.label ?? '?'}` : 'Subject table';
  const setCol = (i: number, patch: Partial<TableCol>) => cur && set(cur.id, { cols: (cur.cols ?? []).map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const tableRows = (e: Element) => Math.floor((e.h ?? 0) / (e.rowH || 1));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" data-designer>
      <input type="hidden" name="elements" value={JSON.stringify(els)} />
      <input type="hidden" name="font" value={def} />
      <FontLoader f={fctx} elements={els} />
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">Add:</span>
          <button type="button" className="btn !py-1" onClick={() => add('field')}>+ Field</button>
          <button type="button" className="btn !py-1" onClick={() => add('text')}>+ Fixed text</button>
          <button type="button" className="btn !py-1" onClick={() => add('photo')}>+ Photo</button>
          <button type="button" className="btn !py-1" onClick={() => add('table')}>+ Subject table</button>
          <button type="button" className="btn !py-1" onClick={() => add('signature')} disabled={!signatures.length}
            title={signatures.length ? 'Place a digital signature' : 'Add a signature first under Marksheet Templates › Digital signatures'}>+ Signature</button>
          <label className="ml-auto flex items-center gap-1">Page font
            <select className="input !w-auto !py-1" value={def} onChange={(e) => setDef(e.target.value)} data-page-font>{fonts.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} /> Sample values</label>
        </div>
        <div ref={page} className="relative w-full select-none overflow-hidden rounded border border-slate-300 bg-white shadow-sm"
          style={{ aspectRatio: `${bgW} / ${bgH}`, containerType: 'inline-size', touchAction: 'none' }}
          onPointerMove={move} onPointerUp={up} onPointerDown={() => setSel(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={bgUrl} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full" />
          {els.map((e) => (
            <div key={e.id} data-el={e.kind} style={{ ...boxStyle(e), minHeight: e.h ? undefined : '0.8cqw', cursor: 'move', outline: e.id === sel ? '2px solid #2563eb' : '1px dashed rgba(37,99,235,.55)', background: e.id === sel ? 'rgba(37,99,235,.07)' : undefined }}
              onPointerDown={(ev) => down(ev, e, 'move')}>
              <ElementBody e={e} data={data} widthPt={widthPt} editing f={fctx} />
              {e.id === sel && <span onPointerDown={(ev) => down(ev, e, 'size')} title="Drag to resize"
                style={{ position: 'absolute', right: -5, bottom: -5, width: 10, height: 10, background: '#2563eb', borderRadius: 2, cursor: 'nwse-resize' }} />}
            </div>
          ))}
          <FitText deps={`${JSON.stringify(els)}|${def}|${sample}`} />
        </div>
        <p className="mt-1 text-xs text-slate-500">Drag a box to move it, its blue corner to resize. Arrow keys nudge the selected box (Shift for bigger steps); Delete removes it.</p>
      </div>

      <div className="space-y-3 text-sm">
        <div className="card !p-3">
          <div className="mb-2 font-semibold">On this page ({els.length})</div>
          <ul className="max-h-56 space-y-0.5 overflow-y-auto">
            {els.map((e) => <li key={e.id}><button type="button" onClick={() => setSel(e.id)} className={`w-full rounded px-2 py-1 text-left ${e.id === sel ? 'bg-blue-50 font-medium text-blue-800' : 'hover:bg-slate-50'}`}>{label(e)}</button></li>)}
          </ul>
        </div>
        {cur && (
          <div className="card !p-3 space-y-2" data-props>
            <div className="flex items-center justify-between"><span className="font-semibold">{label(cur)}</span>
              <button type="button" className="text-red-600 hover:underline" onClick={() => { setEls((xs) => xs.filter((e) => e.id !== cur.id)); setSel(null); }}>Remove</button></div>
            {cur.kind === 'field' && <>
              <label className="block">Shows<select className="input !py-1" value={cur.key} onChange={(e) => set(cur.id, { key: e.target.value })}>{opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
              <label className="block">Words before the value (optional)<input className="input !py-1" value={cur.text ?? ''} onChange={(e) => set(cur.id, { text: e.target.value })} placeholder="e.g. Reg. No: " /></label>
            </>}
            {cur.kind === 'text' && <label className="block">Text<textarea className="input !py-1" rows={2} value={cur.text ?? ''} onChange={(e) => set(cur.id, { text: e.target.value })} /></label>}
            <div className="grid grid-cols-2 gap-2">
              <label>Left %<N v={cur.x} on={(n) => set(cur.id, { x: n })} /></label>
              <label>Top %<N v={cur.y} on={(n) => set(cur.id, { y: n })} /></label>
              <label>Width %<N v={cur.w} on={(n) => set(cur.id, { w: n })} min={1} /></label>
              {cur.h !== undefined && <label>Height %<N v={cur.h} on={(n) => set(cur.id, { h: n })} min={1} /></label>}
            </div>
            {cur.kind === 'signature' && <>
              <label className="block">Signature
                <select className="input !py-1" value={cur.sig ?? ''} onChange={(e) => set(cur.id, { sig: e.target.value })} data-el-sig>
                  {signatures.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
              <p className="text-xs text-slate-500">The signature keeps its shape inside the box. It is left out when “Digital signature: no” is chosen at printing.</p>
            </>}
            {cur.kind !== 'photo' && cur.kind !== 'signature' && <>
              <label className="block">Font
                <select className="input !py-1" value={cur.font ?? ''} onChange={(e) => set(cur.id, { font: e.target.value || undefined })} data-el-font
                  style={{ fontFamily: (fonts.find((f) => f.key === (cur.font || def)) ?? fonts[0]).family }}>
                  <option value="">Page font ({fonts.find((f) => f.key === def)?.label ?? def})</option>
                  {fonts.map((f) => <option key={f.key} value={f.key} style={{ fontFamily: f.family }}>{f.label}</option>)}
                </select></label>
              <div className="grid grid-cols-2 gap-2">
                <label>Font size (pt)<N v={cur.size} on={(n) => set(cur.id, { size: n })} step={0.5} min={4} max={72} /></label>
                <label>Colour<input type="color" className="input !h-8 !p-0.5" value={cur.color ?? '#111111'} onChange={(e) => set(cur.id, { color: e.target.value })} /></label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1"><input type="checkbox" checked={!!cur.bold} onChange={(e) => set(cur.id, { bold: e.target.checked })} /> Bold</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={!!cur.upper} onChange={(e) => set(cur.id, { upper: e.target.checked })} /> CAPITALS</label>
                {cur.kind !== 'table' && <select className="input !w-auto !py-1" value={cur.align ?? 'left'} onChange={(e) => set(cur.id, { align: e.target.value as Align })}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select>}
              </div>
              {cur.kind !== 'table' && <label className="block">Long text
                <select className="input !py-1" value={cur.fit ?? 'none'} onChange={(e) => set(cur.id, { fit: e.target.value === 'none' ? undefined : e.target.value as Fit })} data-el-fit>
                  {FITS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
            </>}
            {cur.kind === 'table' && <>
              <label className="block">Row height (% of page height)<N v={cur.rowH} on={(n) => set(cur.id, { rowH: n })} min={0.5} max={20} /></label>
              <p className="text-xs text-slate-500">Fits {tableRows(cur)} subject row(s). One row per subject the student took, in the exam&apos;s order.</p>
              <div className="font-medium">Columns <span className="font-normal text-slate-500">(left / width in % of the table; long text is shrunk to fit unless you choose otherwise)</span></div>
              {(cur.cols ?? []).map((c, i) => (
                <div key={i} className="grid grid-cols-[1fr_56px_56px_64px_16px] items-center gap-1 border-b border-slate-100 pb-1" data-col>
                  <select className="input !px-1 !py-1" value={c.key} onChange={(e) => setCol(i, { key: e.target.value })}>{TABLE_COLS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
                  <N v={c.x} on={(n) => setCol(i, { x: n })} />
                  <N v={c.w} on={(n) => setCol(i, { w: n })} min={1} />
                  <select className="input !px-1 !py-1" value={c.align} onChange={(e) => setCol(i, { align: e.target.value as Align })}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select>
                  <button type="button" className="text-red-600" title="Remove column" onClick={() => set(cur.id, { cols: (cur.cols ?? []).filter((_, j) => j !== i) })}>×</button>
                  <select className="input col-span-4 !px-1 !py-0.5 text-xs" value={c.fit ?? 'shrink'} onChange={(e) => setCol(i, { fit: e.target.value as Fit })} title="When the text is longer than the column">
                    {FITS.map(([k, l]) => <option key={k} value={k}>Long text: {l}</option>)}</select>
                </div>
              ))}
              <button type="button" className="btn !py-1" onClick={() => set(cur.id, { cols: [...(cur.cols ?? []), { key: 'marks', x: 0, w: 15, align: 'center' }] })}>+ Column</button>
            </>}
          </div>
        )}
        {!cur && <p className="text-slate-500">Select a box on the page to change it.</p>}
      </div>
    </div>
  );
}
