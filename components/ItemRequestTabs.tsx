import Link from 'next/link';
import { can, canAny, type SessionUser } from '@/lib/auth';

/** Tabs of the Item Requests module. */
export function ItemRequestTabs({ u, at }: { u: SessionUser; at: 'mine' | 'new' | 'desk' | 'reports' | 'settings' }) {
  const tabs = [
    can(u, 'CD_ITEM_REQUEST_PRV') && ['mine', 'My Requests', '/item-requests'],
    can(u, 'CD_ITEM_REQUEST_PRV', 'WRITE') && ['new', 'New Request', '/item-requests/new'],
    can(u, 'CD_ITEM_ISSUE_PRV') && ['desk', 'Item Desk', '/item-requests/desk'],
    canAny(u, ['CD_ITEM_REPORT_PRV', 'CD_ITEM_ISSUE_PRV', 'CD_ITEM_REQUEST_SETUP_PRV']) && ['reports', 'Reports', '/item-requests/reports'],
    can(u, 'CD_ITEM_REQUEST_SETUP_PRV') && ['settings', 'Settings', '/item-requests/settings'],
  ].filter(Boolean) as [string, string, string][];
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map(([k, l, h]) => <Link key={k} href={h} className={`-mb-px border-b-2 px-3 py-2 text-sm ${k === at ? 'border-sky-600 font-semibold text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{l}</Link>)}
    </div>
  );
}
