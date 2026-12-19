import Link from 'next/link';
import { money } from '@/lib/util';
import { competitionFees, feeState } from '@/lib/cmpFees';
import { Back } from '@/components/ui';
import { CompFeeRows } from './CompFeeRows';
import { setFeePortal } from '../feeActions';

/** Competition › Fees (organisers only): who paid, who is pending, exceptions – for the whole competition. */
export async function FeesTab({ c, status, cat }: { c: Record<string, any>; status: string | null; cat: string | null }) {
  const id = String(c.id);
  const all = await competitionFees(id);
  const withState = all.map((d) => ({ d, st: feeState(d), cat: String(d.description).split(' – ').slice(1).join(' – ') }));
  const cats = [...new Set(withState.map((x) => x.cat))].sort();
  const rows = withState.filter((x) => (!status || x.st.key === status || (status === 'OPEN' && ['PENDING', 'PARTIAL', 'REQUESTED'].includes(x.st.key))) && (!cat || x.cat === cat));
  const sum = (f: (d: Record<string, any>) => number) => all.reduce((t, d) => t + f(d), 0);
  const count = (k: string) => withState.filter((x) => x.st.key === k).length;
  const link = (p: Record<string, string | null>) => `/competitions/${id}?${new URLSearchParams(Object.entries({ tab: 'fees', status, cat, ...p }).filter(([, v]) => v) as [string, string][])}`;
  const back = link({});
  return (
    <div className="space-y-4" data-fees-tab>
      <div className="grid gap-3 sm:grid-cols-5">
        {[['Fees', money(sum((d) => Number(d.amount))), `${all.length} student fee(s)`], ['Collected', money(sum((d) => Number(d.paid_amount))), `${count('PAID')} paid`],
          ['Exceptions', money(sum((d) => Number(d.exempted_amount))), `${count('EXEMPT')} given · ${count('REQUESTED')} requested`],
          ['Pending', money(sum((d) => Number(d.balance_amount))), `${count('PENDING') + count('PARTIAL')} student(s)`]].map(([l, v, sub]) => (
          <div key={l} className="card py-3"><div className="text-xs uppercase text-slate-500">{l}</div><div className="text-xl font-bold">{v}</div><div className="text-xs text-slate-500">{sub}</div></div>))}
        <form action={setFeePortal.bind(null, id)} className="card py-3 text-sm"><Back to={back} />
          <div className="text-xs uppercase text-slate-500">Student / parent login</div>
          <div className="my-1">{c.fee_portal_flag === 'N' ? 'Hidden from students and parents' : 'Shown to students and parents'}</div>
          <input type="hidden" name="fee_portal" value={c.fee_portal_flag === 'N' ? 'Y' : 'N'} /><button className="btn btn-sm" data-toggle-portal>{c.fee_portal_flag === 'N' ? 'Show it' : 'Hide it'}</button></form>
      </div>
      <div className="card overflow-x-auto">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {[['', 'All'], ['OPEN', 'Not settled'], ['PENDING', 'Pending'], ['REQUESTED', 'Exception requested'], ['PAID', 'Paid'], ['EXEMPT', 'Exception given']].map(([k, l]) => (
            <Link key={k} href={link({ status: k || null })} className={`btn btn-sm ${(status ?? '') === k ? 'btn-primary' : ''}`}>{l}</Link>))}
          {cats.length > 1 && <span className="ml-2 flex flex-wrap gap-1">{[['', 'All categories'], ...cats.map((x) => [x, x])].map(([k, l]) => <Link key={k} href={link({ cat: k || null })} className={`btn btn-sm ${(cat ?? '') === k ? 'btn-primary' : ''}`}>{l}</Link>)}</span>}
        </div>
        {rows.length ? <CompFeeRows compId={id} rows={rows.map((x) => x.d)} back={back} act showClass /> : <p className="muted">No fees here.</p>}
        <p className="muted mt-2">Guests from other schools pay through their school – see Guest Fees.</p>
      </div>
    </div>
  );
}
