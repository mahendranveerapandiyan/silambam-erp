import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { refOptions } from '@/lib/dt';
import { money, todayISO } from '@/lib/util';
import { resolvePeriod, monthLabel } from '@/lib/period';
import { buildReport } from '@/lib/financeReports';
import { PageHeader, Select, Empty, type SP, s } from '@/components/ui';
import { AutoSubmit, PrintButton } from '@/components/client';
import { PeriodFilter } from '@/components/PeriodFilter';

const TABS: [string, string][] = [['pnl', 'Profit & Loss'], ['stock', 'Stock Valuation'], ['suppliers', 'Suppliers'], ['gst', 'GST on Purchases']];

/** Financial statements with Excel (CSV) export and print / PDF. */
export default async function Statements({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_FINANCE_REPORT_PRV');
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === s(sp.tab)) ? s(sp.tab)! : 'pnl';
  const per = await resolvePeriod(u.enterpriseId, sp, { allMonths: true, defaultAll: true });
  const bu = s(sp.bu);
  const bus = await refOptions('business-units', u.enterpriseId, todayISO());
  const tables = await buildReport(tab, u.enterpriseId, per.from, per.to, bu);
  const q = new URLSearchParams({ tab, ay: per.ay?.value ?? '', month: per.month ?? 'ALL', ...(bu ? { bu } : {}) });
  const period = tab === 'stock' ? `as of ${todayISO()}` : per.month ? monthLabel(per.month) : per.ay?.label ?? '';
  return (
    <div className="max-w-[100rem]">
      <PageHeader title="Financial Statements" subtitle={`${TABS.find(([k]) => k === tab)![1]} · ${period}${bu ? ` · ${bus.find((b) => b.value === bu)?.label ?? ''}` : ''}`}
        actions={<><a className="btn" href={`/finance/statements/export?${q}`}>Download Excel (CSV)</a><PrintButton /></>} />
      <div className="mb-3 flex flex-wrap gap-1 border-b border-slate-200 no-print">
        {TABS.map(([k, l]) => <Link key={k} href={`/finance/statements?${new URLSearchParams({ ...Object.fromEntries(q), tab: k })}`} className={`-mb-px border-b-2 px-3 py-2 text-sm ${k === tab ? 'border-sky-600 font-semibold text-sky-800' : 'border-transparent text-slate-600'}`}>{l}</Link>)}
      </div>
      <form className="card mb-4 flex flex-wrap gap-2 no-print">
        <input type="hidden" name="tab" value={tab} />
        {tab !== 'stock' && <PeriodFilter p={per} allMonths />}
        <Select name="bu" options={bus} value={bu} empty="All business units" className="input w-auto" />
        <AutoSubmit />
      </form>
      {tables.map((t) => (
        <div key={t.title} className="card mb-4 overflow-x-auto" data-statement={t.title}>
          <h2 className="h2">{t.title}</h2>
          <table className="tbl text-sm">
            <thead><tr>{t.head.map((h, i) => <th key={i} className={i && t.money?.includes(i) ? 'text-right' : ''}>{h}</th>)}</tr></thead>
            <tbody>{t.rows.map((r, i) => {
              const section = r.slice(1).every((c) => c === '');
              return <tr key={i} className={section ? 'bg-slate-50 font-semibold' : String(r[0]).startsWith('Total') ? 'font-semibold' : ''}>{r.map((c, j) => <td key={j} className={j && t.money?.includes(j) ? 'whitespace-nowrap text-right' : ''}>{j && t.money?.includes(j) && c !== '' ? money(c) : c}</td>)}</tr>;
            })}</tbody>
            {t.foot && <tfoot><tr className="font-bold">{t.foot.map((c, j) => <td key={j} className={`${j && t.money?.includes(j) ? 'whitespace-nowrap text-right' : ''} ${typeof c === 'number' && c < 0 ? 'text-red-700' : ''}`}>{j && t.money?.includes(j) && c !== '' ? money(c) : c}</td>)}</tr></tfoot>}
          </table>
          {!t.rows.length && <Empty>Nothing in this period.</Empty>}
        </div>
      ))}
      <p className="muted">Purchases on credit count as expenses on the purchase date; paying the supplier later is not counted again.</p>
    </div>
  );
}
