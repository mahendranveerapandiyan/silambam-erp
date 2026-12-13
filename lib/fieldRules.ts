import 'server-only';
import { cache } from 'react';
import { sql } from './db';
import { ENTITIES } from './entities';

/*
 * Configuration › Field Settings: per page, any optional field can be hidden or made mandatory (and back).
 * Fields the system always needs are listed as "always" (shown and mandatory). A hidden field keeps
 * its saved value. The page marks the inputs as
 * required (with *) and the save checks them, so a missing value is refused with a message.
 * Additional fields keep their own Mandatory setting (Configuration › Additional Fields).
 */

/** `also`: more inputs that belong to the field (hidden with it, e.g. a unit or a worked-out date). */
export type RuleField = { name: string; label: string; locked?: boolean; also?: string[] };
export type RulePage = { code: string; label: string; group: string; fields: RuleField[]; note?: string };

const f = (name: string, label: string, locked = false): RuleField => ({ name, label, locked });
const PERSON = (kind: 'STUDENT' | 'STAFF'): RuleField[] => [
  f('first_name', 'First Name', true), f('title_code', 'Title'), f('middle_name', 'Middle Name'), f('last_name', 'Last Name / Initial'), f('known_as', 'Known As'),
  f('date_of_birth', 'Date of Birth'), f('gender_code', 'Gender'), f('blood_group_code', 'Blood Group'), f('marital_status_code', 'Marital Status'),
  f('nationality_code', 'Nationality'), f('religion_code', 'Religion'), f('mother_tongue_code', 'Mother Tongue'), f('phone', 'Mobile'), f('alt_phone', 'Alternate Phone'),
  f('email', 'Email'), f('address_line1', 'Address Line 1'), f('address_line2', 'Address Line 2'), f('city', 'City'), f('country_code', 'Country'), f('state_code', 'State'),
  f('postal_code', 'Postal Code'), f('emergency_contact_name', 'Emergency Contact Name'), f('emergency_contact_phone', 'Emergency Contact Phone'),
  ...(kind === 'STUDENT' ? [f('weight_kg', 'Weight (kg)'), f('height_cm', 'Height (cm)')] : []), f('medical_notes', 'Medical Notes / Allergies'), f('photo', 'Photo (on hire / admission)'),
];

export const RULE_PAGES: RulePage[] = [
  { code: 'STUDENT', label: 'Students – personal details', group: 'Students', fields: PERSON('STUDENT'), note: 'Add New Student, Admission Form and the student’s Personal Details tab. Ignored when an existing person number is used.' },
  { code: 'STUDENT_ASSIGNMENT', label: 'Students – admission / assignment', group: 'Students', note: 'Add New Student, Admission Form and student actions (promotion, transfer …).',
    fields: [f('business_unit_id', 'Business Unit', true), f('branch_id', 'Branch', true), f('class_id', 'Class', true), f('section_id', 'Section', true), f('fee_frequency_code', 'Fee Frequency', true),
      f('academic_year_id', 'Academic Year'), f('student_grade_id', 'Grade / Level'), f('house_id', 'House'), f('club_id', 'Club'), f('community_id', 'Community'), f('person_type_id', 'Person Type'),
      f('competition_category_code', 'Competition Category'), f('fee_amount', 'Fee Amount'), f('action_reason_code', 'Action Reason')] },
  { code: 'STUDENT_PARENTS', label: 'Students – parents / guardian (admission)', group: 'Students', note: 'The Parents / Guardian section of Add New Student and the Admission Form.',
    fields: ['father', 'mother', 'guardian'].flatMap((r) => { const R = r[0].toUpperCase() + r.slice(1); return [f(`${r}_name`, `${R} – Name`), f(`${r}_phone`, `${R} – Phone`), f(`${r}_email`, `${R} – Email`), f(`${r}_occupation`, `${R} – Occupation`)]; }) },
  { code: 'STAFF', label: 'Staff – personal details', group: 'Staff', fields: PERSON('STAFF'), note: 'Hire Staff and the staff member’s Personal Details tab. Ignored when an existing person number is used.' },
  { code: 'STAFF_ASSIGNMENT', label: 'Staff – hire / assignment', group: 'Staff', note: 'Hire Staff and staff actions (promotion, transfer …).',
    fields: [f('business_unit_id', 'Business Unit', true), f('legal_employer_id', 'Legal Employer'), f('branch_id', 'Branch'), f('location_id', 'Location'), f('department_id', 'Department'), f('job_id', 'Job'),
      f('position_id', 'Position'), f('manager_person_id', 'Manager'), f('staff_grade_id', 'Grade'), f('employment_type_code', 'Employment Type'), f('employment_category_code', 'Employment Category'),
      f('payroll_status_code', 'Payroll Status'), f('person_type_id', 'Person Type'), f('action_reason_code', 'Action Reason'), { ...f('pb_value', 'Probation Period (on hire)'), also: ['pb_end'] }, f('nt_value', 'Notice Period (on hire)')] },
  { code: 'SEPARATION', label: 'Staff – termination', group: 'Staff', note: 'Staff profile › Terminate.',
    fields: [f('notification_date', 'Notification Date', true), f('last_working_date', 'Last Working Date', true), f('rehire_eligible', 'Rehire Recommendation', true), f('reason_code', 'Reason'), f('comments', 'Comments')] },
  { code: 'RESIGNATION', label: 'Staff – resignation (employee)', group: 'Staff', note: 'My Profile › Resign.', fields: [f('last_working_date', 'Last Working Date', true), f('reason_code', 'Reason', true), f('comments', 'Comments')] },
  { code: 'CUSTOMER', label: 'Customers & Suppliers', group: 'Finance',
    fields: [f('name', 'Display Name', true), f('gst_treatment', 'GST Treatment', true), f('company_name', 'Company Name'), f('email', 'Email'), f('phone', 'Phone'), f('pan', 'PAN'),
      f('payment_terms_code', 'Payment Terms'), f('billing_address', 'Billing Address'), f('billing_city', 'Billing City'), f('billing_pincode', 'Billing PIN Code'),
      f('notes', 'Remarks'), f('bank_details', 'Bank Details')] },
  { code: 'FINANCE_ENTRY', label: 'Income & Expenses – new entry', group: 'Finance', fields: [f('category', 'Category', true), f('amount', 'Amount', true), f('txn_date', 'Date'), f('business_unit_id', 'Business Unit'), f('description', 'Description'), f('bill', 'Bill (photo / PDF)')] },
  { code: 'PURCHASE', label: 'Inventory Purchase', group: 'Finance', fields: [f('business_unit_id', 'Business Unit', true), f('supplier_id', 'Supplier'), f('reference', 'Bill / Invoice No.'), f('bill_date', 'Bill Date'), f('description', 'Description'), f('bill', 'Bill (photo / PDF)')] },
  { code: 'ITEM', label: 'Inventory – items', group: 'Inventory', fields: [f('name', 'Name', true), f('category_code', 'Category', true), f('size_label', 'Size / Variant'), f('hsn_code', 'HSN / SAC'), f('unit_price', 'Sale Price'), f('reorder_level', 'Reorder Level')] },
  { code: 'ITEM_REQUEST', label: 'Item Requests – new request', group: 'Inventory', fields: [f('reason', 'Reason', true)] },
  { code: 'CALENDAR_EVENT', label: 'Calendar – holidays & events', group: 'Calendar',
    fields: [f('title', 'Title', true), f('event_type_code', 'Type', true), f('start_date', 'From', true), f('end_date', 'To'), f('start_time', 'Start Time'), f('end_time', 'End Time'), f('location', 'Location'), f('description', 'Description')] },
  ...Object.values(ENTITIES).map((e) => ({
    code: `setup:${e.key}`, label: `${e.group} › ${e.plural}`, group: 'Setup',
    fields: [f('name', 'Name', true), ...e.fields.filter((x) => x.name !== 'name' && x.type !== 'yesno').map((x) => f(x.name, x.label, !!x.required))],
  })),
];

export const rulePage = (code: string) => RULE_PAGES.find((p) => p.code === code);

export type FieldSetting = { required: boolean; visible: boolean };

/** Settings of a page's fields: name → mandatory / visible (only fields with a saved setting). */
export const fieldSettings = cache(async (enterpriseId: string, page: string) => {
  const rows = await sql`select field_name, required_flag, visible_flag from field_rule where enterprise_id = ${enterpriseId} and page_code = ${page}`;
  return Object.fromEntries(rows.map((r) => [r.field_name as string, { required: r.required_flag === 'Y', visible: r.visible_flag !== 'N' }])) as Record<string, FieldSetting>;
});

/** Fields of a page made mandatory: name → 'Y' (kept for callers that only need that). */
export const fieldRules = async (enterpriseId: string, page: string) =>
  Object.fromEntries(Object.entries(await fieldSettings(enterpriseId, page)).filter(([, s]) => s.required && s.visible).map(([k]) => [k, 'Y' as const])) as Record<string, 'Y' | 'N'>;

/** The fields of a page that are mandatory by setting (not counting the always-mandatory ones; never hidden ones). */
export async function requiredFields(enterpriseId: string, page: string) {
  const p = rulePage(page);
  if (!p) return [];
  const s = await fieldSettings(enterpriseId, page);
  return p.fields.filter((x) => !x.locked && s[x.name]?.required && s[x.name]?.visible !== false);
}

/** The fields hidden on a page. */
export async function hiddenFields(enterpriseId: string, page: string) {
  const p = rulePage(page);
  if (!p) return [];
  const s = await fieldSettings(enterpriseId, page);
  return p.fields.filter((x) => !x.locked && s[x.name]?.visible === false);
}

const filled = (v: FormDataEntryValue | null | undefined) => (v instanceof File ? v.size > 0 : typeof v === 'string' ? v.trim() !== '' : false);

/** Refuse a save when a field made mandatory is empty. `fd` may be the form or a plain object of its values. */
export async function enforceRequired(enterpriseId: string, page: string, fd: FormData | Record<string, unknown>, opts: { skip?: string[] } = {}) {
  for (const x of await requiredFields(enterpriseId, page)) {
    if (opts.skip?.includes(x.name)) continue;
    const v = fd instanceof FormData ? fd.getAll(x.name) : [fd[x.name] as FormDataEntryValue | null];
    if (!v.some(filled)) throw new Error(`${x.label} is required`);
  }
}
