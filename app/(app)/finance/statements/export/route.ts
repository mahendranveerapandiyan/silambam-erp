import { requirePriv } from '@/lib/auth';
import { resolvePeriod, monthLabel } from '@/lib/period';
import { buildReport, toCsv } from '@/lib/financeReports';
import { todayISO } from '@/lib/util';

/** Financial statements as CSV (opens in Excel). */
export async function GET(req: Request) {
  const u = await requirePriv('CD_FINANCE_REPORT_PRV');
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const tab = ['pnl', 'stock', 'suppliers', 'gst'].includes(sp.tab) ? sp.tab : 'pnl';
  const per = await resolvePeriod(u.enterpriseId, sp, { allMonths: true, defaultAll: true });
  const bu = sp.bu || null;
  const tables = await buildReport(tab, u.enterpriseId, per.from, per.to, bu);
  const period = tab === 'stock' ? `as of ${todayISO()}` : per.month ? monthLabel(per.month) : per.ay?.label ?? '';
  const name = ({ pnl: 'profit-and-loss', stock: 'stock-valuation', suppliers: 'supplier-summary', gst: 'gst-on-purchases' } as Record<string, string>)[tab] ?? 'report';
  return new Response(toCsv(tables, `${name.replace(/-/g, ' ')} – ${period}`), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${(per.month ?? per.ay?.label ?? todayISO()).replace(/\s+/g, '-')}.csv"` },
  });
}
