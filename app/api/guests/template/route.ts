import { getUser, can } from '@/lib/auth';
import { guestWorkbook } from '@/lib/guestExcel';

/** Excel template for guest participants (?data=1: with the guests already recorded, ?school=: of one school). */
export async function GET(req: Request) {
  const u = await getUser();
  if (!u || !can(u, 'CD_COMPETITION_GUEST_PRV')) return new Response('Forbidden', { status: 403 });
  const p = new URL(req.url).searchParams;
  const school = p.get('school');
  const buf = await guestWorkbook(u.enterpriseId, p.get('data') === '1', school && /^\d+$/.test(school) ? school : null);
  return new Response(new Uint8Array(buf), { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="guest-participants${p.get('data') === '1' ? '' : '-template'}.xlsx"`,
  } });
}
