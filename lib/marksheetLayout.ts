/*
 * Marksheet layout: what can be placed on an uploaded marksheet design and where.
 * Positions and sizes are percentages of the page (x, w of the width; y, h of the height),
 * font sizes are points on an A4 page – so a layout prints the same at any image resolution.
 * Shared by the designer (browser) and the print page (server); no server-only imports here.
 */

export type Align = 'left' | 'center' | 'right';
/** Text longer than its box: shrink the letters to fit one line, wrap onto two lines (shrinking if still too long), cut it off, or let it run past the box. */
export type Fit = 'shrink' | 'wrap' | 'cut' | 'none';
export const FITS: [Fit, string][] = [['shrink', 'Shrink to fit'], ['wrap', 'Wrap to 2 lines'], ['cut', 'Cut off'], ['none', 'Run past the box']];
export type TableCol = { key: string; x: number; w: number; align: Align; fit?: Fit };
export type Element = {
  id: string;
  kind: 'field' | 'text' | 'photo' | 'table' | 'signature';
  sig?: string;          // signature: the marksheet_signature id
  key?: string;          // field: what to print
  text?: string;         // text: fixed words; field: optional prefix
  x: number; y: number; w: number; h?: number;
  size?: number;         // pt
  font?: string;         // a FONTS key or custom:<id>; empty = the template's font
  bold?: boolean;
  upper?: boolean;
  align?: Align;
  color?: string;
  fit?: Fit;             // field / text: long text (default: run past the box)
  rowH?: number;         // table: row height, % of page height
  cols?: TableCol[];     // table columns: x / w are % of the table width
};

/** Single values that can be placed on the page. */
export const FIELDS: { key: string; label: string; sample: string }[] = [
  { key: 'serial_no', label: 'Marksheet No. (S.No)', sample: 'MS-0001' },
  { key: 'candidate_name', label: 'Name of Candidate', sample: 'ARUN KUMAR' },
  { key: 'registration_no', label: 'Registration No. (Student No.)', sample: 'STU-00125' },
  { key: 'person_number', label: 'Person No.', sample: '100125' },
  { key: 'level', label: 'Level / Grade appeared for (Pattayam level)', sample: 'Level 1 - Arambam' },
  { key: 'level_achieved', label: 'Level / Grade promoted to (passed students)', sample: 'Level 2' },
  { key: 'year_of_passing', label: 'Year of Passing', sample: '2026' },
  { key: 'month_year', label: 'Month & Year of exam', sample: 'December 2026' },
  { key: 'exam_name', label: 'Exam name', sample: 'Belt Exam – Dec 2026' },
  { key: 'exam_date', label: 'Exam date', sample: '14/12/2026' },
  { key: 'exam_type', label: 'Exam type', sample: 'Grade Exam' },
  { key: 'academic_year', label: 'Academic year', sample: '2026-27' },
  { key: 'class', label: 'Class', sample: 'Kids Batch' },
  { key: 'section', label: 'Section', sample: 'A' },
  { key: 'branch', label: 'Branch', sample: 'Madurai Branch' },
  { key: 'business_unit', label: 'Business unit', sample: 'Madurai' },
  { key: 'father', label: "Father's name", sample: 'KUMAR R' },
  { key: 'mother', label: "Mother's name", sample: 'LATHA K' },
  { key: 'date_of_birth', label: 'Date of birth', sample: '05/06/2015' },
  { key: 'age', label: 'Age', sample: '11' },
  { key: 'gender', label: 'Gender', sample: 'Male' },
  { key: 'total_max', label: 'Total – full marks', sample: '400' },
  { key: 'total_pass', label: 'Total – pass marks', sample: '140' },
  { key: 'total_obtained', label: 'Total – marks obtained', sample: '342' },
  { key: 'percentage', label: 'Percentage', sample: '85.5%' },
  { key: 'rating', label: 'Overall grade (rating)', sample: 'A' },
  { key: 'result', label: 'Result', sample: 'PASS' },
  { key: 'issue_date', label: 'Date of issue (printing date)', sample: '20/12/2026' },
];

/** Columns of the subject table. */
export const TABLE_COLS: { key: string; label: string; sample: string[] }[] = [
  { key: 'sno', label: 'S.No', sample: ['1', '2', '3', '4'] },
  { key: 'subject', label: 'Subject', sample: ['Silambam Basics', 'Stick Rotation', 'Footwork', 'Theory'] },
  { key: 'max', label: 'Full marks', sample: ['100', '100', '100', '100'] },
  { key: 'pass', label: 'Pass marks', sample: ['35', '35', '35', '35'] },
  { key: 'marks', label: 'Marks obtained', sample: ['88', '79', '91', '84'] },
  { key: 'grade', label: 'Grade', sample: ['A', 'B', 'O', 'A'] },
  { key: 'pf', label: 'Pass / Fail', sample: ['P', 'P', 'P', 'P'] },
];

/** Fonts offered for marksheets. Google fonts load from fonts.googleapis.com; the others are on every computer. */
export type FontOpt = { key: string; label: string; family: string; google?: string; url?: string };
export const FONTS: FontOpt[] = [
  { key: 'poppins', label: 'Poppins', family: "'Poppins', Arial, sans-serif", google: 'Poppins:wght@400;700' },
  { key: 'montserrat', label: 'Montserrat', family: "'Montserrat', Arial, sans-serif", google: 'Montserrat:wght@400;700' },
  { key: 'roboto', label: 'Roboto', family: "'Roboto', Arial, sans-serif", google: 'Roboto:wght@400;700' },
  { key: 'opensans', label: 'Open Sans', family: "'Open Sans', Arial, sans-serif", google: 'Open+Sans:wght@400;700' },
  { key: 'lato', label: 'Lato', family: "'Lato', Arial, sans-serif", google: 'Lato:wght@400;700' },
  { key: 'oswald', label: 'Oswald (narrow)', family: "'Oswald', Arial, sans-serif", google: 'Oswald:wght@400;700' },
  { key: 'merriweather', label: 'Merriweather (serif)', family: "'Merriweather', Georgia, serif", google: 'Merriweather:wght@400;700' },
  { key: 'playfair', label: 'Playfair Display (serif)', family: "'Playfair Display', Georgia, serif", google: 'Playfair+Display:wght@400;700' },
  { key: 'cinzel', label: 'Cinzel (classic capitals)', family: "'Cinzel', Georgia, serif", google: 'Cinzel:wght@400;700' },
  { key: 'greatvibes', label: 'Great Vibes (script)', family: "'Great Vibes', cursive", google: 'Great+Vibes' },
  { key: 'dancing', label: 'Dancing Script (handwriting)', family: "'Dancing Script', cursive", google: 'Dancing+Script:wght@400;700' },
  { key: 'notosanstamil', label: 'Noto Sans Tamil (தமிழ்)', family: "'Noto Sans Tamil', 'Noto Sans', Arial, sans-serif", google: 'Noto+Sans+Tamil:wght@400;700' },
  { key: 'muktamalar', label: 'Mukta Malar (தமிழ்)', family: "'Mukta Malar', Arial, sans-serif", google: 'Mukta+Malar:wght@400;700' },
  { key: 'catamaran', label: 'Catamaran (தமிழ்)', family: "'Catamaran', Arial, sans-serif", google: 'Catamaran:wght@400;700' },
  { key: 'arial', label: 'Arial', family: 'Arial, Helvetica, sans-serif' },
  { key: 'times', label: 'Times New Roman', family: "'Times New Roman', Times, serif" },
  { key: 'georgia', label: 'Georgia', family: 'Georgia, serif' },
  { key: 'verdana', label: 'Verdana', family: 'Verdana, Geneva, sans-serif' },
  { key: 'courier', label: 'Courier New', family: "'Courier New', Courier, monospace" },
];
export const customFont = (f: { id: string | number; name: string }): FontOpt => ({ key: `custom:${f.id}`, label: `${f.name} (uploaded)`, family: `'MsFont${f.id}', Arial, sans-serif`, url: `/api/marksheet-font/${f.id}` });
export const fontFamily = (fonts: FontOpt[], key: string | undefined, fallback: string) =>
  (fonts.find((f) => f.key === key) ?? fonts.find((f) => f.key === fallback) ?? FONTS[0]).family;

/** The CSS that loads the fonts a page uses. */
export function fontCss(fonts: FontOpt[], used: string[]) {
  const pick = fonts.filter((f) => used.includes(f.key));
  const g = pick.filter((f) => f.google).map((f) => `family=${f.google}`);
  return [
    g.length ? `@import url('https://fonts.googleapis.com/css2?${g.join('&')}&display=swap');` : '',
    ...pick.filter((f) => f.url).map((f) => `@font-face { font-family: '${f.family.match(/'([^']+)'/)?.[1]}'; src: url('${f.url}'); font-display: swap; }`),
  ].join('\n');
}
export const usedFonts = (els: Element[], def: string) => [...new Set([def, ...els.map((e) => e.font).filter((x): x is string => !!x)])];
export const validFont = (k: unknown) => typeof k === 'string' && (FONTS.some((f) => f.key === k) || /^custom:\d+$/.test(k));

export type MarksheetData = { values: Record<string, string>; photoUrl: string | null; rows: Record<string, string>[]; noSignatures?: boolean };
export const signatureUrl = (id: string) => `/api/marksheet-signature/${id}`;

export const SAMPLE: MarksheetData = {
  values: Object.fromEntries(FIELDS.map((f) => [f.key, f.sample])),
  photoUrl: null,
  rows: [0, 1, 2, 3].map((i) => Object.fromEntries(TABLE_COLS.map((c) => [c.key, c.sample[i]]))),
};

let n = 0;
export const newId = () => `e${Date.now().toString(36)}${(n++).toString(36)}`;

/**
 * A starting layout for a portrait mark sheet: candidate details on the left with the
 * photo on the right, the subject table in the middle, totals and result below it.
 * Drag the boxes onto your own design's lines.
 */
export function defaultLayout(): Element[] {
  const f = (key: string, x: number, y: number, w: number, extra: Partial<Element> = {}): Element => ({ id: newId(), kind: 'field', key, x, y, w, size: 11, bold: true, align: 'left', ...extra });
  return [
    f('serial_no', 79, 19.4, 10),
    f('candidate_name', 30.5, 24.2, 38, { upper: true }),
    f('registration_no', 30.5, 27.3, 38),
    f('level', 30.5, 30.4, 38, { upper: true }),
    f('year_of_passing', 30.5, 33.4, 38),
    { id: newId(), kind: 'photo', x: 73.9, y: 23, w: 15.9, h: 13.3 },
    {
      id: newId(), kind: 'table', x: 10.5, y: 43.6, w: 79.3, h: 27, rowH: 3.2, size: 10.5, bold: false,
      cols: [
        { key: 'subject', x: 2, w: 46, align: 'left' }, { key: 'max', x: 49, w: 12.8, align: 'center' }, { key: 'pass', x: 61.8, w: 12.8, align: 'center' },
        { key: 'marks', x: 74.6, w: 12.7, align: 'center' }, { key: 'grade', x: 87.3, w: 12.7, align: 'center' },
      ],
    },
    f('total_max', 49.3, 71.6, 10.2, { align: 'center' }),
    f('total_pass', 59.5, 71.6, 10.2, { align: 'center' }),
    f('total_obtained', 69.6, 71.6, 10.1, { align: 'center' }),
    f('rating', 79.7, 71.6, 10.1, { align: 'center' }),
    f('result', 79.7, 74.6, 10.1, { align: 'center', upper: true }),
  ];
}

const isFit = (v: unknown): v is Fit => FITS.some(([k]) => k === v);
const num = (v: unknown, lo: number, hi: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x * 100) / 100)) : d; };
const align = (v: unknown): Align => (v === 'center' || v === 'right' ? v : 'left');

/** Clean a layout that came from the browser: known kinds and keys only, numbers kept in range. */
export function sanitize(raw: unknown, extraKeys: string[] = []): Element[] {
  if (!Array.isArray(raw)) return [];
  const keys = new Set([...FIELDS.map((f) => f.key), ...extraKeys]);
  const colKeys = new Set(TABLE_COLS.map((c) => c.key));
  const out: Element[] = [];
  for (const r of raw.slice(0, 200) as any[]) {
    if (!r || !['field', 'text', 'photo', 'table', 'signature'].includes(r.kind)) continue;
    const e: Element = { id: String(r.id || newId()).slice(0, 40), kind: r.kind, x: num(r.x, 0, 100, 10), y: num(r.y, 0, 100, 10), w: num(r.w, 1, 100, 20) };
    if (r.kind === 'field') { if (!keys.has(r.key)) continue; e.key = r.key; if (r.text) e.text = String(r.text).slice(0, 60); }
    if (r.kind === 'text') e.text = String(r.text ?? '').slice(0, 500);
    if (r.kind === 'signature') { if (!/^\d+$/.test(String(r.sig ?? ''))) continue; e.sig = String(r.sig); }
    if (r.kind === 'photo' || r.kind === 'table' || r.kind === 'signature') e.h = num(r.h, 1, 100, 10);
    if (r.kind !== 'photo' && r.kind !== 'signature') { if (validFont(r.font)) e.font = r.font; if (r.kind !== 'table' && isFit(r.fit) && r.fit !== 'none') e.fit = r.fit; e.size = num(r.size, 4, 72, 11); e.bold = !!r.bold; e.upper = !!r.upper; e.align = align(r.align); e.color = /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : undefined; }
    if (r.kind === 'table') {
      e.rowH = num(r.rowH, 0.5, 20, 3);
      e.cols = (Array.isArray(r.cols) ? r.cols : []).filter((c: any) => c && colKeys.has(c.key)).slice(0, 10)
        .map((c: any) => ({ key: c.key, x: num(c.x, 0, 100, 0), w: num(c.w, 1, 100, 10), align: align(c.align), ...(isFit(c.fit) ? { fit: c.fit } : {}) }));
    }
    out.push(e);
  }
  return out;
}
