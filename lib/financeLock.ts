import 'server-only';
import { sql } from './db';
import type { SessionUser } from './auth';
import { fmtDate } from './util';

/** Finance › Month Lock: entries dated on or before this day cannot be added, changed or deleted (administrators excepted). */
export async function financeLockedUntil(enterpriseId: string): Promise<string | null> {
  const [e] = await sql`select finance_locked_until from enterprise where id = ${enterpriseId}`;
  return e?.finance_locked_until ?? null;
}

export async function assertFinanceOpen(u: SessionUser, ...dates: (string | null | undefined)[]) {
  if (u.roles.includes('ADMIN')) return;
  const lock = await financeLockedUntil(u.enterpriseId);
  if (!lock) return;
  const bad = dates.find((d) => d && String(d).slice(0, 10) <= lock);
  if (bad) throw new Error(`Finance is locked up to ${fmtDate(lock)} – entries dated ${fmtDate(String(bad).slice(0, 10))} cannot be added, changed or deleted. Ask an administrator.`);
}
