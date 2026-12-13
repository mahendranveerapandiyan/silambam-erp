import { requirePriv } from '@/lib/auth';
import { BulkUpload } from '@/components/people/BulkUpload';
import type { SP } from '@/components/ui';

export default async function Page({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_STAFF_BULK_PRV', 'WRITE');
  return <BulkUpload u={u} kind="STAFF" sp={await searchParams} />;
}
