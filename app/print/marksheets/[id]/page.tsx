import { notFound, redirect } from 'next/navigation';
import { requireUser, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fontOptions, marksheetData, printableCandidates, printsAll } from '@/lib/marksheets';
import { PrintSheets } from '../../PrintSheets';
import type { SP } from '@/components/ui';

/** The numbered marksheets of the chosen candidates, ready to print. */
export default async function PrintMarksheets({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requireUser();
  if (!printsAll(u) && !can(u, 'CD_MARKSHEET_PRV')) redirect('/forbidden');
  const { id } = await params;
  const sp = await searchParams;
  const [exam] = await sql`select * from exam where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!exam) notFound();
  const tid = typeof sp.t === 'string' && /^\d+$/.test(sp.t) ? sp.t : exam.marksheet_template_id;
  const [t] = tid ? await sql`select id, name, bg_width, bg_height, elements, font, extract(epoch from last_update_date)::bigint v from marksheet_template where id = ${tid} and enterprise_id = ${u.enterpriseId}` : [];
  if (!t) notFound();
  const want = new Set(String(sp.c ?? '').split(',').filter((x) => /^\d+$/.test(x)));
  const cands = (await printableCandidates(u, exam)).filter((c) => want.has(String(c.id)));
  const ids = cands.map((c) => String(c.id));
  const serials = new Map(cands.filter((c) => c.serial_no).map((c) => [String(c.id), c.serial_no as string]));
  const data = await marksheetData(exam, ids, serials);
  const bg = sp.bg !== '0';
  const sg = sp.sg !== '0';
  if (!sg) for (const d of data.values()) d.noSignatures = true;
  const q = (b: boolean) => `/print/marksheets/${id}?t=${t.id}&bg=${b ? 1 : 0}${sg ? '' : '&sg=0'}&c=${ids.join(',')}`;
  return <PrintSheets t={t} fonts={await fontOptions(u.enterpriseId)} background={bg} back={`/exams/${id}?tab=marksheets`} toggleHref={q(!bg)} note={exam.name}
    pages={ids.filter((x) => data.has(x)).map((x) => ({ key: x, data: data.get(x)! }))} />;
}
