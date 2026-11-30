import 'server-only';
import { sql } from './db';
import type { SessionUser } from './auth';
import type { MenuGroup } from './menu';

/**
 * Enterprise controls (Configuration › Enterprise). Roles keep their privileges; the controls only
 * disable the menu entries and buttons:
 *  - fees: "Fees are managed by class incharges" unticked → fee entries disabled for class incharges
 *    (users who are also administrators or accountants keep them)
 *  - admission: "Staff can admit students" unticked → the Admission Form disabled for everyone but administrators
 */
export async function enterpriseControls(u: SessionUser) {
  const [e] = await sql`select incharge_fees_flag, staff_admission_flag from enterprise where id = ${u.enterpriseId}`;
  const admin = u.roles.includes('ADMIN');
  return {
    feesOff: e?.incharge_fees_flag === 'N' && u.roles.includes('INCHARGE') && !admin && !u.roles.includes('ACCOUNTANT'),
    admissionOff: e?.staff_admission_flag === 'N' && !admin,
  };
}

export const FEES_OFF_NOTE = 'Fees are managed by the office – switched off for class incharges in Configuration › Enterprise';
export const ADMISSION_OFF_NOTE = 'Staff cannot admit students – switched off in Configuration › Enterprise';

/** Marks the menu entries a control switches off as disabled (they stay visible, greyed out). */
export function applyControls(menu: MenuGroup[], c: { feesOff: boolean; admissionOff: boolean }): MenuGroup[] {
  return menu.map((g) => ({
    ...g,
    items: g.items.map((i) =>
      c.feesOff && i.href.startsWith('/fees') ? { ...i, disabled: FEES_OFF_NOTE }
        : c.admissionOff && i.href === '/students/admission-form' ? { ...i, disabled: ADMISSION_OFF_NOTE } : i),
  }));
}
