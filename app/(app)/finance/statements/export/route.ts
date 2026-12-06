import { requirePriv } from '@/lib/auth';
import { resolveRange, rangeLabel } from '@/lib/period';
import { buildReport, toCsv } from '@/lib/financeReports';
import { todayISO } from '@/lib/util';

/** Financial statements as CSV (opens in Excel). */
export async function GET(req: Request) {
  const u = await requirePriv('CD_FINANCE_REPORT_PRV');
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const tab = ['pnl', 'stock', 'suppliers', 'gst'].includes(sp.tab) ? sp.tab : 'pnl';
  const per = resolveRange(sp, { from: `${todayISO().slice(0, 7)}-01`, to: todayISO() });
  const bu = sp.bu || null;
  const tables = await buildReport(tab, u.enterpriseId, per.from, per.to, bu);
  const period = tab === 'stock' ? `as of ${todayISO()}` : rangeLabel(per);
  const name = ({ pnl: 'profit-and-loss', stock: 'stock-valuation', suppliers: 'supplier-summary', gst: 'gst-on-purchases' } as Record<string, string>)[tab] ?? 'report';
  return new Response(toCsv(tables, `${name.replace(/-/g, ' ')} – ${period}`), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${`${per.from}-to-${per.to}`}.csv"` },
  });
}
