import { getUser, canAny } from '@/lib/auth';
import { lookupGstin } from '@/lib/gstLookup';

/** Registered name and address of a GSTIN (for the customer / supplier form). */
export async function GET(req: Request) {
  const u = await getUser();
  if (!u || !canAny(u, ['CD_CUSTOMER_PRV'])) return Response.json({ configured: true, ok: false, error: 'Not allowed' }, { status: 403 });
  const gstin = new URL(req.url).searchParams.get('gstin') ?? '';
  return Response.json(await lookupGstin(u.enterpriseId, gstin), { headers: { 'Cache-Control': 'no-store' } });
}
