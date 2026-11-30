import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { portalStudentIds } from '@/lib/receipts';
import { ReceiptView, loadReceipt } from '@/components/ReceiptView';

/** A parent / student opens their own fee receipt. */
export default async function PortalReceipt({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePriv('CD_PORTAL_PRV');
  const { id } = await params;
  const p = await loadReceipt(id, u.enterpriseId);
  if (!p || !(await portalStudentIds(u)).includes(String(p.person_id))) notFound();
  return <ReceiptView p={p} enterpriseId={u.enterpriseId} back={<Link href={`/portal?s=${p.person_id}`} className="btn">Back</Link>} />;
}
