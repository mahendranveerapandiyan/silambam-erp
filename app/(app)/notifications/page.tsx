import { NotificationsView } from '@/components/NotificationsView';
import type { SP } from '@/components/ui';

export default async function Notifications({ searchParams }: { searchParams: SP }) {
  return <NotificationsView searchParams={searchParams} />;
}
