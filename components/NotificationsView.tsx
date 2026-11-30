import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import { PageHeader, Flash, Badge, Empty, type SP, s as one } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { markRead, clearRead } from '@/app/(app)/notifications/actions';

const CAT: Record<string, [string, 'blue' | 'amber' | 'gray']> = { FYI: ['FYI', 'blue'], APPROVAL: ['Approval', 'amber'], INFO: ['Info', 'gray'] };

/** Everything the bell has told the user. */
export async function NotificationsView({ searchParams, base = '/notifications' }: { searchParams: SP; base?: string }) {
  const u = await requireUser();
  const sp = await searchParams;
  const show = one(sp.show) === 'unread' ? 'unread' : 'all';
  const rows = await sql`select * from notification where user_id = ${u.id} ${show === 'unread' ? sql`and read_at is null` : sql``} order by created_at desc, id desc limit 300`;
  const [{ n }] = await sql`select count(*)::int n from notification where user_id = ${u.id} and read_at is null`;
  const back = show === 'unread' ? `${base}?show=unread` : base;
  return (
    <div className="max-w-4xl">
      <PageHeader title="Notifications" subtitle={<>{n} unread{base === '/notifications' ? ' · FYI notifications are set in Configuration › Approval Rules (Student Added / Student Details Changed)' : ''}</>}
        actions={<>
          {n > 0 && <form action={markRead.bind(null, null)}><input type="hidden" name="_back" value={back} /><button className="btn">Mark all as read</button></form>}
          <form action={clearRead}><input type="hidden" name="_back" value={back} /><ConfirmButton className="btn" message="Delete all notifications you have already read?">Clear read</ConfirmButton></form>
        </>} />
      <Flash sp={sp} />
      <div className="mb-3 flex gap-2">
        <Link href={base} className={`rounded-full border px-3 py-1 text-sm ${show === 'all' ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>All</Link>
        <Link href={`${base}?show=unread`} className={`rounded-full border px-3 py-1 text-sm ${show === 'unread' ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>Unread ({n})</Link>
      </div>
      <div className="card divide-y p-0">
        {rows.map((x) => (
          <div key={x.id} className={`flex items-start gap-3 px-4 py-3 ${x.read_at ? '' : 'bg-sky-50/60'}`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><Badge color={CAT[x.category]?.[1] ?? 'gray'}>{CAT[x.category]?.[0] ?? x.category}</Badge>
                <Link href={`/notifications/open/${x.id}`} className={`hover:underline ${x.read_at ? '' : 'font-semibold'}`}>{x.title}</Link></div>
              {x.body && <div className="mt-1 whitespace-pre-line text-sm text-slate-600">{x.body}</div>}
              <div className="mt-1 text-xs text-slate-400">{x.actor ? `${x.actor} · ` : ''}{fmtDateTime(x.created_at)}</div>
            </div>
            <form action={markRead.bind(null, String(x.id))}>
              <input type="hidden" name="_back" value={back} />{x.read_at && <input type="hidden" name="_unread" value="1" />}
              <button className="btn btn-sm whitespace-nowrap">{x.read_at ? 'Mark unread' : 'Mark read'}</button>
            </form>
          </div>
        ))}
        {!rows.length && <div className="p-4"><Empty>{show === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}</Empty></div>}
      </div>
    </div>
  );
}
