import Link from 'next/link';
import { enterpriseControls, STUDENT_EDIT_NOTE } from '@/lib/controls';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getAsOf } from '@/lib/asof';
import { ActionForm } from '@/components/people/ActionForm';
import { AccessGuard } from '@/components/people/AccessGuard';
import type { SP } from '@/components/ui';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_STUDENT_ACTION_PRV', 'WRITE');
  const { id } = await params;
  const asOf = await getAsOf();
  if (!(await enterpriseControls(u)).studentEdit.includes('ASSIGNMENT'))
    return <div className="card max-w-2xl border-amber-300 bg-amber-50 text-sm">{STUDENT_EDIT_NOTE}. <Link href={`/students/${id}`} className="underline">Back to the student</Link></div>;
  return (
    <AccessGuard u={u} kind="STUDENT" personId={id} asOf={asOf}>
      <ActionForm u={u} kind="STUDENT" personId={id} asOf={asOf} sp={await searchParams} />
    </AccessGuard>
  );
}
