import { requirePriv } from '@/lib/auth';
import { MassAction } from '@/components/people/MassAction';
import type { SP } from '@/components/ui';

export default async function Page({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_STUDENT_BULK_PRV', 'WRITE');
  return <MassAction u={u} kind="STUDENT" sp={await searchParams} />;
}
