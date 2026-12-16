import Link from 'next/link';

/** Setup steps shown as a train of stops: done ✓, current, and the ones not reached yet. */
export function Train({ steps, step, reached, href }: { steps: readonly string[]; step: number; reached: number; href: (n: number) => string | null }) {
  return (
    <ol className="mb-4 flex flex-wrap items-center gap-1 text-sm" aria-label="Setup steps" data-train>
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < reached && n !== step;
        const link = n <= reached && n !== step ? href(n) : null;
        const inner = (
          <span className={`flex items-center gap-2 rounded-full border px-3 py-1 ${n === step ? 'border-sky-600 bg-sky-600 text-white' : done ? 'border-green-600 bg-green-50 text-green-800' : 'border-slate-300 bg-white text-slate-500'}`}>
            <span className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold ${n === step ? 'bg-white text-sky-700' : done ? 'bg-green-600 text-white' : 'bg-slate-200'}`}>{done ? '✓' : n}</span>{label}
          </span>
        );
        return <li key={n} className="flex items-center gap-1">{link ? <Link href={link}>{inner}</Link> : inner}{n < steps.length && <span className="h-px w-3 bg-slate-300" />}</li>;
      })}
    </ol>
  );
}

export function StepButtons({ last }: { last?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2 sm:col-span-full">
      <button className="btn">Save</button>
      {!last && <button name="_next" value="1" className="btn btn-primary">Save &amp; Next →</button>}
    </div>
  );
}
