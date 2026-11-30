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
  const [e] = await sql`select incharge_fees_flag, staff_admission_flag, staff_student_edit from enterprise where id = ${u.enterpriseId}`;
  const admin = u.roles.includes('ADMIN');
  return {
    /** student sections this user may change (administrators: all) */
    studentEdit: admin ? STUDENT_AREAS : STUDENT_AREAS.filter((a) => String(e?.staff_student_edit ?? 'PERSONAL').split(',').includes(a)),
    feesOff: e?.incharge_fees_flag === 'N' && u.roles.includes('INCHARGE') && !admin && !u.roles.includes('ACCOUNTANT'),
    admissionOff: e?.staff_admission_flag === 'N' && !admin,
  };
}

/** Student profile sections (lookup STUDENT_CHANGE_AREA) – Enterprise › Controls says which ones staff may change. */
export const STUDENT_AREAS = ['PERSONAL', 'CONTACTS', 'IDENTIFICATION', 'PHOTO', 'ASSIGNMENT', 'AOR'] as const;
export type StudentArea = (typeof STUDENT_AREAS)[number];
export const STUDENT_EDIT_NOTE = 'Staff cannot change this part of a student – set in Configuration › Enterprise › Controls';

/** Refuses a change to a student section that staff may not change (server side check). */
export async function assertStudentEdit(u: SessionUser, kind: string, area: StudentArea) {
  if (kind !== 'STUDENT') return;
  const c = await enterpriseControls(u);
  if (!c.studentEdit.includes(area))
    throw new Error(`${AREA_LABEL[area]} of a student cannot be changed by staff. Staff may change: ${c.studentEdit.map((a) => AREA_LABEL[a]).join(', ') || 'nothing'} (Configuration › Enterprise › Controls).`);
}
export const AREA_LABEL: Record<StudentArea, string> = { PERSONAL: 'Personal details', CONTACTS: 'Contacts', IDENTIFICATION: 'Identification', PHOTO: 'Photo / QR code', ASSIGNMENT: 'Assignment actions', AOR: 'Responsibilities' };

export const FEES_OFF_NOTE = 'Fees are managed by the office – switched off for class incharges in Configuration › Enterprise';
export const ADMISSION_OFF_NOTE = 'Staff cannot admit students – switched off in Configuration › Enterprise';

/** Marks the menu entries a control switches off as disabled (they stay visible, greyed out). */
export function applyControls(menu: MenuGroup[], c: { feesOff: boolean; admissionOff: boolean; studentEdit?: readonly string[] }): MenuGroup[] {
  return menu.map((g) => ({
    ...g,
    items: g.items.map((i) =>
      c.feesOff && i.href.startsWith('/fees') ? { ...i, disabled: FEES_OFF_NOTE }
        : c.admissionOff && i.href === '/students/admission-form' ? { ...i, disabled: ADMISSION_OFF_NOTE } : i),
  }));
}
