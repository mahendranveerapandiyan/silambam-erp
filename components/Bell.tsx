import Link from 'next/link';
import { sql } from '@/lib/db';
import type { SessionUser } from '@/lib/auth';
import { fmtDateTime } from '@/lib/util';
import { Icon } from './icons';
import { CloseOnOutside } from './CloseOnOutside';

/** Header bell: unread count and the latest notifications (opens without JavaScript). */
export async function Bell({ u, all = '/notifications', className = 'text-slate-600 hover:bg-slate-100' }: { u: SessionUser; all?: string; className?: string }) {
  const [{ n }] = await sql`select count(*)::int n from notification where user_id = ${u.id} and read_at is null`;
  const latest = await sql`select id, title, body, actor, created_at, read_at from notification where user_id = ${u.id} order by created_at desc, id desc limit 8`;
  return (
    <details className="relative" data-bell>
      <CloseOnOutside selector="details[data-bell]" />
      <summary className={`relative flex cursor-pointer list-none items-center rounded-lg px-2.5 py-2 ${className} [&::-webkit-details-marker]:hidden`} title="Notifications" aria-label={`Notifications${n ? ` (${n} unread)` : ''}`}>
        <Icon name="bell" className="h-5 w-5" />
        {n > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[1.15rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[1.15rem] text-white">{n > 99 ? '99+' : n}</span>}
      </summary>
      <div className="absolute right-0 z-50 mt-1 w-80 text-slate-800 max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:w-auto overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b px-3 py-2 text-sm"><b>Notifications</b>{n > 0 && <span className="text-xs text-slate-500">{n} unread</span>}</div>
        <ul className="max-h-96 divide-y overflow-y-auto">
          {latest.map((x) => (
            <li key={x.id}><Link href={`/notifications/open/${x.id}`} className={`block px-3 py-2 text-sm hover:bg-slate-50 ${x.read_at ? 'text-slate-500' : 'bg-sky-50/60'}`}>
              <div className={x.read_at ? '' : 'font-semibold text-slate-900'}>{x.title}</div>
              {x.body && <div className="line-clamp-2 text-xs">{x.body}</div>}
              <div className="mt-0.5 text-[11px] text-slate-400">{x.actor ? `${x.actor} · ` : ''}{fmtDateTime(x.created_at)}</div>
            </Link></li>
          ))}
          {!latest.length && <li className="px-3 py-6 text-center text-sm text-slate-500">No notifications yet.</li>}
        </ul>
        <Link href={all} className="block border-t px-3 py-2 text-center text-sm font-medium text-sky-700 hover:bg-slate-50">See all notifications</Link>
      </div>
    </details>
  );
}
