import Link from 'next/link';
import { NotificationsView } from '@/components/NotificationsView';
import type { SP } from '@/components/ui';

export default async function PortalNotifications({ searchParams }: { searchParams: SP }) {
  return <><Link href="/portal" className="btn mb-3">Back</Link><NotificationsView searchParams={searchParams} base="/portal/notifications" /></>;
}
