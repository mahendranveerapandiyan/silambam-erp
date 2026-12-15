import { PushToggle } from '@/components/PushToggle';
import { NotificationsView } from '@/components/NotificationsView';
import type { SP } from '@/components/ui';

export default async function Notifications({ searchParams }: { searchParams: SP }) {
  return <><div className="mb-3 max-w-3xl"><PushToggle /></div><NotificationsView searchParams={searchParams} /></>;
}
