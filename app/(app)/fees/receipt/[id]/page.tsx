import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, canAny } from '@/lib/auth';
import { assertStudentAccess } from '@/lib/scope';
import { todayISO } from '@/lib/util';
import { ReceiptView, loadReceipt } from '@/components/ReceiptView';

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  if (!canAny(u, ['CD_FEE_COLLECT_PRV', 'CD_FEE_SUMMARY_PRV', 'CD_STUDENT_DIRECTORY_PRV'])) notFound();
  const { id } = await params;
  const p = await loadReceipt(id, u.enterpriseId);
  if (!p) notFound();
  await assertStudentAccess(u, p.person_id, todayISO()).catch(() => notFound());
  return <ReceiptView p={p} enterpriseId={u.enterpriseId} back={<Link href={`/students/${p.person_id}?tab=fees`} className="btn">Student</Link>} />;
}
