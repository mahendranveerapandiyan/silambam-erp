'use client';
import { useEffect, useRef, useState } from 'react';
import { fmtTime } from '@/lib/cmpConfig';

/*
 * Countdown for a round or a skill: start, pause, reset; a rest countdown between rounds.
 * Beeps and turns red when the time is up. `presets` lets the scorer switch between rounds.
 */
export function Timer({ presets, rest = 0, extra = 30 }: { presets: { label: string; sec: number }[]; rest?: number; extra?: number }) {
  const [i, setI] = useState(0);
  const [left, setLeft] = useState(presets[0]?.sec ?? 0);
  const [run, setRun] = useState(false);
  const [mode, setMode] = useState<'round' | 'rest'>('round');
  const end = useRef<number | null>(null);
  const [custom, setCustom] = useState('');
  const beep = () => { try { const a = new AudioContext(); const o = a.createOscillator(); o.frequency.value = 880; o.connect(a.destination); o.start(); setTimeout(() => { o.stop(); a.close(); }, 600); } catch { /* no sound */ } };
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => {
      const l = Math.max(0, Math.round(((end.current ?? Date.now()) - Date.now()) / 1000));
      setLeft(l);
      if (l <= 0) { setRun(false); beep(); }
    }, 200);
    return () => clearInterval(t);
  }, [run]);
  const start = () => { end.current = Date.now() + left * 1000; setRun(true); };
  // extra time (injury time, stoppage …): added to the clock whether it runs or not
  const add = (sec: number) => { if (!(sec > 0)) return; if (run && end.current) end.current += sec * 1000; setLeft((l) => l + sec); setAdded((a) => a + sec); };
  const [added, setAdded] = useState(0);
  const parse = (v: string) => { const m = /^(\d+):(\d{1,2})$/.exec(v.trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(Number(v) * 60) || 0; };
  const pause = () => setRun(false);
  const load = (k: number, m: 'round' | 'rest' = 'round') => { setRun(false); setI(k); setMode(m); setAdded(0); setLeft(m === 'rest' ? rest : presets[k]?.sec ?? 0); };
  const total = mode === 'rest' ? rest : presets[i]?.sec ?? 0;
  const up = left === 0 && total > 0;
  return (
    <div className={`rounded-xl border p-3 ${up ? 'border-red-400 bg-red-50' : mode === 'rest' ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`} data-timer>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input !w-auto !py-1" value={mode === 'rest' ? 'rest' : String(i)} onChange={(e) => (e.target.value === 'rest' ? load(i, 'rest') : load(Number(e.target.value)))}>
          {presets.map((p, k) => <option key={k} value={k}>{p.label} ({fmtTime(p.sec)})</option>)}
          {rest > 0 && <option value="rest">Rest ({fmtTime(rest)})</option>}
        </select>
        <span className={`font-mono text-4xl font-bold tabular-nums ${up ? 'text-red-600' : ''}`} data-left>{fmtTime(left)}</span>
        {!run ? <button type="button" className="btn btn-primary" onClick={start} disabled={left <= 0}>▶ Start</button> : <button type="button" className="btn" onClick={pause}>⏸ Pause</button>}
        <button type="button" className="btn" onClick={() => load(i, mode)}>↺ Reset</button>
        {mode === 'round' && i < presets.length - 1 && <button type="button" className="btn" onClick={() => load(i + 1)}>Next ›</button>}
        {mode === 'round' && rest > 0 && <button type="button" className="btn" onClick={() => load(i, 'rest')}>Rest</button>}
        {up && <span className="font-semibold text-red-600">Time!</span>}
        <span className="ml-auto flex flex-wrap items-center gap-1 text-sm" data-extra-time>
          {extra > 0 && <button type="button" className="btn" onClick={() => add(extra)}>+{fmtTime(extra)}</button>}
          <input className="input !w-20 !py-1" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="m:ss" title="Extra time to add, e.g. 0:45 or 1:00" />
          <button type="button" className="btn" onClick={() => { add(parse(custom)); setCustom(''); }}>Add time</button>
          {added > 0 && <span className="text-xs text-amber-700">+{fmtTime(added)} added</span>}
        </span>
      </div>
    </div>
  );
}
