'use client';
import { useEffect, useRef, useState } from 'react';

/** Draw a signature with mouse / finger; the PNG goes into a hidden input (name). */
export function SignaturePad({ name = 'drawn' }: { name?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [val, setVal] = useState('');
  const drawing = useRef(false);
  useEffect(() => {
    const c = ref.current!; const x = c.getContext('2d')!;
    x.lineWidth = 2.5; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#0f172a';
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    const down = (e: PointerEvent) => { drawing.current = true; c.setPointerCapture(e.pointerId); const [a, b] = pos(e); x.beginPath(); x.moveTo(a, b); };
    const move = (e: PointerEvent) => { if (!drawing.current) return; const [a, b] = pos(e); x.lineTo(a, b); x.stroke(); };
    const up = () => { if (!drawing.current) return; drawing.current = false; setVal(c.toDataURL('image/png')); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointerleave', up);
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointerleave', up); };
  }, []);
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setVal(''); };
  return (
    <div>
      <canvas ref={ref} width={600} height={200} aria-label="Signature pad" data-signature-pad
        className="h-32 w-full max-w-md touch-none rounded-md border border-dashed border-slate-400 bg-white" />
      <input type="hidden" name={name} value={val} />
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500"><button type="button" className="btn btn-sm" onClick={clear}>Clear</button>Sign inside the box with the mouse or a finger</div>
    </div>
  );
}
