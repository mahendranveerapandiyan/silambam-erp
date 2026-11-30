import Link from 'next/link';
import { EVENTS_ENABLED } from '@/lib/features';
import { PageHeader } from '@/components/ui';

/** All /events pages: hidden while the Events module is switched off. */
export default function EventsLayout({ children }: { children: React.ReactNode }) {
  if (EVENTS_ENABLED) return children;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Events" subtitle="This module is switched off for now." />
      <div className="card muted">Events, tournaments and their setup are not available at the moment. <Link className="link" href="/">Back to the dashboard</Link></div>
    </div>
  );
}
