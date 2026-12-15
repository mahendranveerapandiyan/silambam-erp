import type { CSSProperties } from 'react';
import { fontFamily, fontCss, usedFonts, type Element, type MarksheetData, type FontOpt, type Fit, type Align, signatureUrl } from '@/lib/marksheetLayout';
import { FitText } from './FitText';

/*
 * One marksheet page: the uploaded design as the background and the layout's values on it.
 * Sizes use container units (cqw) so the page looks the same on screen, in the designer
 * and on paper. Used by the designer (browser) and the print page (server).
 */

export const pageWidthPt = (bgW: number, bgH: number) => (bgW > bgH ? 841.89 : 595.28);
const pt = (size: number, widthPt: number) => `${(size / widthPt) * 100}cqw`;

export type FontCtx = { fonts: FontOpt[]; def: string };
export function textStyle(e: Element, widthPt: number, f?: FontCtx): CSSProperties {
  return {
    ...(f ? { fontFamily: fontFamily(f.fonts, e.font, f.def) } : {}),
    fontSize: pt(e.size ?? 11, widthPt), fontWeight: e.bold ? 700 : 400, textAlign: e.align ?? 'left', color: e.color ?? '#111',
    textTransform: e.upper ? 'uppercase' : undefined, lineHeight: 1.2,
  };
}

/** What goes inside an element's box. */
export function ElementBody({ e, data, widthPt, editing, f }: { e: Element; data: MarksheetData; widthPt: number; editing?: boolean; f?: FontCtx }) {
  if (e.kind === 'photo') {
    return data.photoUrl
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={data.photoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      : editing ? <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(100,116,139,.25)', fontSize: 11, color: '#334155' }}>Photo</div> : null;
  }
  if (e.kind === 'signature') {
    if (data.noSignatures || !e.sig) return null;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={signatureUrl(e.sig)} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />;
  }
  if (e.kind === 'table') {
    const h = e.h || 1;
    return (
      <div style={{ position: 'relative', width: '100%', height: '100%', ...textStyle(e, widthPt, f) }}>
        {data.rows.map((r, i) => (
          <div key={i} style={{ position: 'absolute', left: 0, right: 0, top: `${((i * (e.rowH ?? 3)) / h) * 100}%`, height: `${((e.rowH ?? 3) / h) * 100}%` }}>
            {(e.cols ?? []).map((c) => (
              <div key={c.key} style={{ position: 'absolute', top: 0, bottom: 0, left: `${c.x}%`, width: `${c.w}%`, display: 'flex', alignItems: 'center',
                justifyContent: c.align === 'center' ? 'center' : c.align === 'right' ? 'flex-end' : 'flex-start' }}>
                <Fitted text={r[c.key] ?? ''} fit={c.fit ?? 'shrink'} align={c.align} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }
  const v = e.kind === 'text' ? (e.text ?? '') : `${e.text ?? ''}${data.values[e.key ?? ''] ?? ''}`;
  if (e.fit && e.fit !== 'none') return <div style={textStyle(e, widthPt, f)}><Fitted text={v} fit={e.fit} align={e.align ?? 'left'} multi={e.kind === 'text'} /></div>;
  return <div style={{ ...textStyle(e, widthPt, f), whiteSpace: e.kind === 'text' ? 'pre-wrap' : 'nowrap' }}>{v}</div>;
}

/**
 * Text kept inside its box. "shrink" and "wrap" are measured in the browser (FitText) and the
 * letters made smaller only as far as needed; "cut" hides what does not fit.
 */
function Fitted({ text, fit, align, multi }: { text: string; fit: Fit; align: Align; multi?: boolean }) {
  const one = fit !== 'wrap' && !multi;
  return (
    <span data-fit={fit === 'shrink' || fit === 'wrap' ? fit : undefined} style={{
      display: 'block', width: '100%', textAlign: align, overflow: fit === 'none' ? 'visible' : 'hidden',
      whiteSpace: one ? 'nowrap' : multi ? 'pre-wrap' : 'normal', lineHeight: one ? undefined : 1.05, ...(fit === 'wrap' ? { overflowWrap: 'anywhere' } : {}),
    } as CSSProperties}>{text}</span>
  );
}

export const boxStyle = (e: Element): CSSProperties => ({
  position: 'absolute', left: `${e.x}%`, top: `${e.y}%`, width: `${e.w}%`, ...(e.h ? { height: `${e.h}%` } : {}),
});

/** Loads the fonts a layout uses (Google fonts and uploaded ones). */
export function FontLoader({ f, elements }: { f: FontCtx; elements: Element[] }) {
  const css = fontCss(f.fonts, usedFonts(elements, f.def));
  return css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null;
}

/** The full page for printing. */
export function MarksheetPage({ bgUrl, bgW, bgH, elements, data, background = true, f }: { bgUrl: string | null; bgW: number; bgH: number; elements: Element[]; data: MarksheetData; background?: boolean; f?: FontCtx }) {
  const widthPt = pageWidthPt(bgW, bgH);
  return (
    <div className="ms-page" style={{ position: 'relative', width: '100%', aspectRatio: `${bgW} / ${bgH}`, containerType: 'inline-size', overflow: 'hidden', background: '#fff' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {background && bgUrl && <img src={bgUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />}
      {elements.map((e) => <div key={e.id} style={boxStyle(e)}><ElementBody e={e} data={data} widthPt={widthPt} f={f} /></div>)}
      <FitText />
    </div>
  );
}
