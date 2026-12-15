import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { enterpriseInfo } from '@/lib/theme';
import { logout } from '../actions';
import { Bell } from '@/components/Bell';
import { maybeSendCalendarReminders } from '@/lib/calendar';
import { maybeAnnounceReleases } from '@/lib/examRelease';

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  await maybeSendCalendarReminders();
  await maybeAnnounceReleases(); // results / marksheets whose release time has come (throttled)
  const ent = await enterpriseInfo(u.enterpriseId);
  return (
    <div className="min-h-screen">
      <header className="flex h-20 items-center gap-3 px-4 no-print" style={{ background: 'var(--header-bg)', color: 'var(--header-text)' }}>
        <Link href="/portal" className="flex min-w-0 items-center gap-3 font-semibold">{ent?.logo_url && <img src={ent.logo_url} alt="" className="h-14 w-auto max-w-[10rem] rounded-lg bg-white/90 object-contain p-0.5" data-header-logo />}<span className="truncate">{ent?.short_name || ent?.name} · caMpus dAy</span></Link>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <Link href="/portal/calendar" className="hover:underline">Calendar</Link>
          <Bell u={u} all="/portal/notifications" className="hover:bg-white/10" />
          <Link href="/portal/account" className="hover:underline">{u.displayName}</Link>
          <form action={logout}><button className="rounded px-2 py-1 hover:bg-white/10">Logout</button></form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl p-4">{children}</main>
    </div>
  );
}
