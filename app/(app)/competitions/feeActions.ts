'use server';
import { sql } from '@/lib/db';
import { requireUser, can } from '@/lib/auth';
import { act, backOf, formObj, todayISO } from '@/lib/util';
import { loadCompetition, registrableStudents } from '@/lib/cmpCompetition';
import { recordPayment } from '@/lib/fees';
import { assertFinanceOpen } from '@/lib/financeLock';
import { requestFeeException } from '@/lib/feeException';

/** Masters (their students) and organisers: mark a competition fee paid, or ask for an exception. */
export async function competitionFeeAction(compId: string, demandId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${compId}`), async () => {
    const organiser = can(u, 'CD_COMPETITION_PRV', 'WRITE');
    if (!organiser && !can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE')) throw new Error('You cannot change competition fees');
    const c = await loadCompetition(compId, u.enterpriseId);
    if (!c) throw new Error('Competition not found');
    const [d] = await sql`select * from fee_demand_v where id = ${demandId} and source_type = 'COMPETITION' and source_id = ${compId} and enterprise_id = ${u.enterpriseId}`;
    if (!d) throw new Error('This is not a fee of this competition');
    if (!organiser && !(await registrableStudents(u, c)).some((s) => String(s.row.person_id) === String(d.person_id))) throw new Error('Only the fees of your own students');
    if (d.cancelled_flag === 'Y') throw new Error('This fee is cancelled');
    if (!(Number(d.balance_amount) > 0)) throw new Error('This fee is already settled');
    const o = formObj(fd);
    if (o.op === 'PAID') {
      const date = o.payment_date ?? todayISO();
      await assertFinanceOpen(u, date);
      let receipt = '';
      await sql.begin(async (tx) => {
        receipt = (await recordPayment(tx, { enterpriseId: u.enterpriseId, personId: String(d.person_id), amount: Number(d.balance_amount), date, mode: o.payment_mode_code ?? 'CASH',
          reference: o.reference, remarks: `Competition fee – ${c.name}`, demandIds: [demandId], by: u.username })).receipt;
      });
      return { msg: `Marked paid – receipt ${receipt}.` };
    }
    if (o.op === 'EXCEPTION') {
      const [pend] = await sql`select 1 from fee_exemption where demand_id = ${demandId} and status_code = 'PENDING'`;
      if (pend) throw new Error('An exception for this fee is already waiting for approval');
      return { msg: await requestFeeException(u, demandId, Number(d.balance_amount), o.reason_code ?? '', o.remarks) };
    }
    throw new Error('Choose what to do');
  });
}

/** Organisers: show / hide the competition fee in the students' and parents' login. */
export async function setFeePortal(compId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${compId}?tab=fees`), async () => {
    if (!can(u, 'CD_COMPETITION_PRV', 'WRITE')) throw new Error('Only organisers');
    const o = formObj(fd);
    await sql`update cmp_competition set fee_portal_flag = ${o.fee_portal === 'Y' ? 'Y' : 'N'}, last_updated_by = ${u.username}, last_update_date = now() where id = ${compId} and enterprise_id = ${u.enterpriseId}`;
    return { msg: o.fee_portal === 'Y' ? 'The competition fee now shows in the students’ and parents’ login.' : 'The competition fee is hidden from students and parents.' };
  });
}
