import Link from 'next/link';
import type { Row } from '@/lib/db';
import type { MarksheetData } from '@/lib/marksheetLayout';
import { layoutOf } from '@/lib/marksheets';
import { MarksheetPage } from '@/components/MarksheetPage';
import { PrintButton } from '@/components/client';

/** Marksheet pages sized for A4 paper (one per sheet), with a small toolbar that does not print. */
export function PrintSheets({ t, pages, background, back, toggleHref, note }: { t: Row; pages: { key: string; data: MarksheetData }[]; background: boolean; back: string; toggleHref?: string; note?: string }) {
  const land = t.bg_width > t.bg_height;
  const [pw, ph] = land ? [297, 210] : [210, 297];
  const width = `min(${pw}mm, ${ph * (t.bg_width / t.bg_height)}mm)`;
  const els = layoutOf(t);
  return (
    <div className="ms-print">
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 ${land ? 'landscape' : 'portrait'}; margin: 0; }
        body { background: #e2e8f0; }
        .popup-backdrop { display: none !important; }
        .ms-sheet { width: ${width}; margin: 0 auto 16px; box-shadow: 0 1px 6px rgba(0,0,0,.2); break-after: page; page-break-after: always; }
        .ms-sheet:last-child { break-after: auto; page-break-after: auto; }
        @media print {
          body { background: #fff; }
          .ms-sheet { margin: 0 auto; box-shadow: none; }
          .ms-page, .ms-page img { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }` }} />
      <div className="no-print sticky top-0 z-10 mb-4 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-4 py-2 text-sm">
        <Link href={back} className="btn">Back</Link>
        <PrintButton />
        {toggleHref && <Link href={toggleHref} className="btn">{background ? 'Text only (pre-printed paper)' : 'Show the design'}</Link>}
        <span className="text-slate-600">{t.name} · {pages.length} page(s){note ? ` · ${note}` : ''}</span>
        <span className="ml-auto text-xs text-slate-500">In the print window choose A4, margins “None” and scale 100%.</span>
      </div>
      {pages.map((p) => (
        <div key={p.key} className="ms-sheet" data-sheet>
          <MarksheetPage bgUrl={`/api/marksheet-bg/${t.id}?v=${t.v}`} bgW={t.bg_width} bgH={t.bg_height} elements={els} data={p.data} background={background} />
        </div>
      ))}
    </div>
  );
}
