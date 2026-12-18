import { requirePriv } from '@/lib/auth';
import { ExcelUpdate } from '@/components/people/ExcelUpdate';
import type { SP } from '@/components/ui';

export default async function Page({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_STUDENT_BULK_PRV', 'WRITE');
  return <ExcelUpdate u={u} kind="STUDENT" sp={await searchParams} />;
}
