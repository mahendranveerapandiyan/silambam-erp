import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { SAMPLE } from '@/lib/marksheetLayout';
import { templateFieldOptions, fontOptions } from '@/lib/marksheets';
import { PrintSheets } from '../../PrintSheets';
import type { SP } from '@/components/ui';

/** A test page with sample values – print it on the real paper to check the alignment. */
export default async function TestPrint({ params, searchParams }: { params: Promise<{ tid: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_MARKSHEET_TEMPLATE_PRV');
  const { tid } = await params;
  const sp = await searchParams;
  const [t] = await sql`select id, name, bg_width, bg_height, elements, font, extract(epoch from last_update_date)::bigint v from marksheet_template where id = ${tid} and enterprise_id = ${u.enterpriseId}`;
  if (!t) notFound();
  const extra = await templateFieldOptions(u.enterpriseId);
  const data = { ...SAMPLE, values: { ...SAMPLE.values, ...Object.fromEntries(extra.map((f) => [f.key, f.sample])) } };
  const bg = sp.bg !== '0';
  return <PrintSheets t={t} fonts={await fontOptions(u.enterpriseId)} background={bg} back={`/exams/marksheets/${tid}`} toggleHref={`/print/marksheet-template/${tid}?bg=${bg ? 0 : 1}`} note="sample values" pages={[{ key: 'sample', data }]} />;
}
