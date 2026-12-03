import 'server-only';
import type { Tx } from './db';
import { sql } from './db';
import { photoToJpeg } from './images';

const MAX_PDF = 5 * 1024 * 1024;

/** A bill / receipt from a form: photos become a JPEG (≤ 400 KB), PDFs are kept as they are (≤ 5 MB). */
export async function readBill(f: FormDataEntryValue | null) {
  if (!f || typeof f === 'string' || f.size === 0) return null;
  if (f.type === 'application/pdf') {
    if (f.size > MAX_PDF) throw new Error('The PDF is larger than 5 MB');
    return { mime: 'application/pdf', data: Buffer.from(await f.arrayBuffer()), name: f.name };
  }
  if (!f.type.startsWith('image/')) throw new Error('Attach a photo or a PDF of the bill');
  const img = await photoToJpeg(f, 500_000, 1600); // readable bills
  return img ? { ...img, name: f.name } : null;
}

export async function saveBill(tx: Tx | typeof sql, enterpriseId: string, by: string, bill: Awaited<ReturnType<typeof readBill>>, link: { financeTxnId?: string; supplierPaymentId?: string }) {
  if (!bill) return;
  await tx`insert into finance_attachment (enterprise_id, finance_txn_id, supplier_payment_id, file_name, mime, data, created_by)
    values (${enterpriseId}, ${link.financeTxnId ?? null}, ${link.supplierPaymentId ?? null}, ${bill.name ?? null}, ${bill.mime}, ${bill.data}, ${by})`;
}
