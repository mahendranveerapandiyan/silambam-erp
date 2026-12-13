import 'server-only';
import type { Tx, Row } from './db';
import { loadUserById } from './auth';
import { hireInTx } from './hire';
import type { Background } from './background';
import type { Siblings } from './siblings';
import { approveSeparation, closeSeparation } from './separation';
import { fmtDate } from './util';
import { markApproved, applyExtension, releaseHold, history as itemHistory } from './itemRequests';

/** What completes / cancels each process when its approval ends. */
export type Handler = {
  onApprove: (tx: Tx, req: Row, actor: string) => Promise<{ resultRef?: string; message?: string }>;
  onReject?: (tx: Tx, req: Row, actor: string) => Promise<void>;
  onWithdraw?: (tx: Tx, req: Row, actor: string) => Promise<void>;
  /** Where to look at the finished transaction. */
  link?: (req: Row) => string | null;
};

/** Payload of a hire / admission request: the form, its extra inputs and the photo. */
export type HirePayload = { o: Record<string, string | null>; attributes: Record<string, unknown>; loginRoles: string[]; photo?: { mime: string; b64: string } | null; background?: Background; siblings?: Siblings; assignmentAttributes?: Record<string, unknown> };

const hireHandler = (kind: 'STUDENT' | 'STAFF'): Handler => ({
  async onApprove(tx, req) {
    // the admission is done as the requester (their classes, their name on the record)
    const requester = req.requested_by_user_id ? await loadUserById(String(req.requested_by_user_id)) : null;
    if (!requester) throw new Error(`The requester (${req.requested_by}) no longer has an active login, so the ${kind === 'STUDENT' ? 'admission' : 'hire'} cannot be completed. Withdraw the request instead.`);
    const p = req.payload as HirePayload;
    const r = await hireInTx(tx, requester, kind, p.o, {
      attributes: p.attributes ?? {}, loginRoles: p.loginRoles ?? [],
      photo: p.photo ? { mime: p.photo.mime, data: Buffer.from(p.photo.b64, 'base64') } : null, background: p.background, siblings: p.siblings, assignmentAttributes: p.assignmentAttributes,
    });
    return { resultRef: r.personId, message: r.msg.trim() };
  },
  link: (req) => (req.status_code === 'APPROVED' && req.result_ref ? `/${kind === 'STUDENT' ? 'students' : 'staff'}/${req.result_ref}` : null),
});

const setExemption = (status: string) => async (tx: Tx, req: Row, actor: string) => {
  await tx`update fee_exemption set status_code = ${status}, decided_by = ${actor}, decided_at = now() where id = ${req.ref_id} and status_code = 'PENDING'`;
};

/** Item Requests: approval makes them ready to hand over; rejection / withdrawal ends them. */
const itemHandler: Handler = {
  async onApprove(tx, req, actor) {
    const r = await markApproved(tx, String(req.ref_id), actor);
    return { resultRef: String(req.ref_id), message: r ? `${r.request_number} is approved – collect the items from the item / store incharge.` : 'Approved' };
  },
  async onReject(tx, req, actor) {
    await tx`update item_request set status_code = 'REJECTED', decided_by = ${actor}, decided_at = now(), last_update_date = now() where id = ${req.ref_id} and status_code = 'PENDING'`;
    const back = await releaseHold(tx, req.ref_id);
    await itemHistory(tx, req.ref_id, 'Rejected', actor, back ? `${back} item(s) back in stock` : null);
  },
  async onWithdraw(tx, req, actor) {
    await tx`update item_request set status_code = 'CANCELLED', last_update_date = now() where id = ${req.ref_id} and status_code = 'PENDING'`;
    const back = await releaseHold(tx, req.ref_id);
    await itemHistory(tx, req.ref_id, 'Cancelled (approval withdrawn)', actor, back ? `${back} item(s) back in stock` : null);
  },
  link: (req) => `/item-requests/${req.ref_id}`,
};

/** Item Pass extension: approval moves the To date. */
const extendHandler: Handler = {
  async onApprove(tx, req, actor) {
    const r = await applyExtension(tx, String(req.ref_id), actor);
    return { resultRef: r ? String(r.id) : undefined, message: r ? `${r.request_number}: the items are now due back on ${r.to_date}.` : 'Approved' };
  },
  async onReject(tx, req, actor) {
    const [x] = await tx`update item_request_extension set status_code = 'REJECTED', decided_by = ${actor}, decided_at = now() where id = ${req.ref_id} and status_code = 'PENDING' returning request_id`;
    if (x) await itemHistory(tx, x.request_id, 'Extension rejected', actor);
  },
  async onWithdraw(tx, req, actor) {
    const [x] = await tx`update item_request_extension set status_code = 'CANCELLED' where id = ${req.ref_id} and status_code = 'PENDING' returning request_id`;
    if (x) await itemHistory(tx, x.request_id, 'Extension withdrawn', actor);
  },
  link: (req) => { const rid = req.result_ref ?? (req.payload as { requestId?: string } | null)?.requestId; return rid ? `/item-requests/${rid}` : null; },
};

/** Expense approval: the entry is written to Finance only when approved. */
const expenseHandler: Handler = {
  async onApprove(tx, req) {
    const p = req.payload as { entry: Record<string, any>; bill: { mime: string; name: string | null; b64: string } | null };
    const [t] = await tx`insert into finance_txn ${tx(p.entry)} returning id`;
    if (p.bill) await tx`insert into finance_attachment (enterprise_id, finance_txn_id, file_name, mime, data, created_by)
      values (${p.entry.enterprise_id}, ${t.id}, ${p.bill.name}, ${p.bill.mime}, ${Buffer.from(p.bill.b64, 'base64')}, ${p.entry.created_by})`;
    return { resultRef: String(t.id), message: `Expense of ₹${p.entry.amount} recorded in Finance` };
  },
  link: (req) => (req.status_code === 'APPROVED' ? `/finance?from=${String((req.payload as { entry: { txn_date: string } }).entry.txn_date).slice(0, 10)}&to=${String((req.payload as { entry: { txn_date: string } }).entry.txn_date).slice(0, 10)}` : null),
};

/** Staff resignation: approval records the Termination action after the last working date. */
const resignationHandler: Handler = {
  async onApprove(tx, req, actor) {
    const s = await approveSeparation(tx, String(req.ref_id), actor);
    return { resultRef: String(s.person_id), message: `Resignation accepted – last working date ${fmtDate(s.last_working_date)}.` };
  },
  onReject: (tx, req, actor) => closeSeparation(tx, String(req.ref_id), 'REJECTED', actor),
  onWithdraw: (tx, req, actor) => closeSeparation(tx, String(req.ref_id), 'WITHDRAWN', actor),
  link: (req) => { const pid = (req.payload as { personId?: string } | null)?.personId ?? req.result_ref; return pid ? `/staff/${pid}` : null; },
};

export const HANDLERS: Record<string, Handler> = {
  RESIGNATION: resignationHandler,
  EXPENSE: expenseHandler,
  ITEM_PASS_EXTEND: extendHandler,
  ITEM_PURCHASE: itemHandler,
  ITEM_PASS: itemHandler,
  STUDENT_ADMISSION: hireHandler('STUDENT'),
  STAFF_HIRE: hireHandler('STAFF'),
  FEE_EXCEPTION: {
    async onApprove(tx, req, actor) {
      const [e] = await tx`select e.status_code, e.amount, d.balance_amount, d.person_id from fee_exemption e join fee_demand_v d on d.id = e.demand_id where e.id = ${req.ref_id}`;
      if (!e) throw new Error('The fee line of this exception no longer exists.');
      if (e.status_code !== 'PENDING') throw new Error(`The fee exception is already ${String(e.status_code).toLowerCase()}.`);
      if (Number(e.amount) > Number(e.balance_amount) + 0.001) throw new Error('The exception now exceeds the open balance (payments were recorded since). Reject or withdraw it.');
      await setExemption('APPROVED')(tx, req, actor);
      return { resultRef: String(e.person_id), message: 'Fee exception applied' };
    },
    onReject: setExemption('REJECTED'),
    onWithdraw: setExemption('WITHDRAWN'),
    link: (req) => { const pid = req.result_ref ?? (req.payload as { personId?: string } | null)?.personId; return pid ? `/fees/students/${pid}` : null; },
  },
};
