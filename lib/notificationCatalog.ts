/*
 * The notifications the app sends by itself, with their default wording. Configuration › Notification
 * Messages changes the title / message of each, or turns one off. {{field}} is replaced by its value.
 * A part between " · " separators whose fields are all empty is left out (so "{{percentage}}%" disappears
 * when there is no percentage). Shared by the settings page (browser) and the sender (server).
 */

export type NField = { key: string; label: string; sample: string };
export type NDef = { code: string; module: string; label: string; to: string; title: string; body: string; fields: NField[]; student?: boolean };

const F = (key: string, label: string, sample: string): NField => ({ key, label, sample });

/** Added to every message. */
export const COMMON_FIELDS: NField[] = [F('school_name', 'School name', 'Silambam Academy'), F('today', "Today's date", '16/12/2026'), F('actor', 'Sent by (person / System)', 'Admin')];
/** Added to messages about one student (looked up only when used). */
export const STUDENT_FIELDS: NField[] = [
  F('student_name', 'Student name', 'Arun Kumar'), F('student_number', 'Student No.', 'STU-BR1-2026-0001'), F('class', 'Class', 'Kids Batch'), F('section', 'Section', 'Section A'),
  F('branch', 'Branch', 'Madurai Branch'), F('grade', 'Grade (current)', 'Level 1 - Arambam'), F('father_name', "Father's name", 'Kumar R'), F('mother_name', "Mother's name", 'Latha K'),
];

const exam = [F('exam_name', 'Exam name', 'Level 1 Grade Exam'), F('exam_date', 'Exam date', '20/12/2026'), F('exam_type', 'Exam type', 'Grade Exam')];
const cal = [
  F('event_title', 'Event title', 'Pongal'), F('event_type', 'Event type', 'Holiday'), F('event_type_lower', 'Event type (small letters)', 'holiday'), F('name', 'Type – title', 'Holiday – Pongal'),
  F('when', 'Dates & time', '14/01/2027 to 16/01/2027'), F('date', 'Start date', '14/01/2027'), F('location', 'Place', 'Main hall'), F('for', 'Who it is for', 'Whole school'),
  F('holiday_note', 'Holiday note', 'No classes – attendance is not taken.'), F('description', 'Description', 'Enjoy the festival'),
];
const cmp = [F('competition_name', 'Competition', 'Inter-School Silambam Meet'), F('start_date', 'Date', '10/01/2027'), F('venue', 'Venue', 'Madurai Stadium'),
  F('categories', 'Categories', 'Boys – Below 10, Girls – Below 10'), F('registration_close', 'Registrations close', '05/01/2027'), F('sport', 'Sport', 'Silambam')];
const appr = [F('request_title', 'Request title', 'Leave request – Ravi'), F('summary', 'Request summary', '2 days from 20/12/2026'), F('requested_by', 'Requested by', 'Ravi')];
const item = [F('request_number', 'Request no.', 'IP-0012'), F('request_type', 'Request type', 'Item Pass'), F('staff_name', 'Staff member', 'Ravi'), F('items', 'Items', 'Stick x 2'), F('to_date', 'Due back on', '20/12/2026')];

export const NOTIFICATIONS: NDef[] = [
  // ---------------- exams
  { code: 'EXAM_NEW', module: 'Exams', label: 'Exam scheduled – assign students', to: 'Class incharges & examiners', title: 'New exam: {{exam_name}} on {{exam_date}} – assign your students',
    body: 'Grades: {{grades}}. Open the exam › Assign Students to enrol the eligible students of your classes; their exam fee is added to their fee page.', fields: [...exam, F('grades', 'Grades', 'Level 1, Level 2')] },
  { code: 'EXAM_REMINDER', module: 'Exams', label: 'Reminder to assign students', to: 'Class incharges & examiners', title: 'Reminder: {{exam_name}} on {{exam_date}} – assign your students',
    body: 'Grades: {{grades}}. Open the exam › Assign Students to enrol the eligible students of your classes; their exam fee is added to their fee page.', fields: [...exam, F('grades', 'Grades', 'Level 1, Level 2')] },
  { code: 'EXAM_RESULT', module: 'Exams', label: 'Result published (to parents / students)', to: 'Parents & students', student: true, title: 'Result published: {{exam_name}}',
    body: '{{student_name}}: {{result}} · {{percentage}}% · grade {{rating}}', fields: [...exam, F('result', 'Result', 'Pass'), F('percentage', 'Percentage', '85.5'), F('rating', 'Overall grade', 'A'), F('total', 'Total marks', '342'), F('max_total', 'Total full marks', '400')] },
  { code: 'EXAM_MARKSHEET', module: 'Exams', label: 'Marksheet available', to: 'Parents & students', student: true, title: 'Marksheet available: {{exam_name}}',
    body: "{{student_name}}'s marksheet can now be viewed and printed", fields: [...exam, F('result', 'Result', 'Pass')] },
  { code: 'EXAM_RESULTS_STAFF', module: 'Exams', label: 'Results published (to incharges)', to: 'Class incharges', title: 'Results published: {{exam_name}}',
    body: '{{students}} student(s) · {{passed}} passed · {{failed}} failed · published by {{actor}}', fields: [...exam, F('students', 'Students', '24'), F('passed', 'Passed', '22'), F('failed', 'Failed', '2')] },
  { code: 'PROGRESS_CARD', module: 'Exams', label: 'Progress card published', to: 'Parents & students', student: true, title: 'Progress card published: {{card_title}}',
    body: 'Open the portal to see it.', fields: [F('card_title', 'Card title', 'Term 1 Progress Card'), F('period', 'Period', '01/06/2026 – 30/11/2026')] },
  // ---------------- competitions
  { code: 'CMP_PUBLISHED_STAFF', module: 'Competitions', label: 'Competition published – register students', to: 'Masters (class incharges) & arena staff', title: 'New competition: {{competition_name}} – register your students',
    body: '{{start_date}} · {{venue}} · Categories: {{categories}} · Registrations close on {{registration_close}}', fields: cmp },
  { code: 'CMP_PUBLISHED_STUDENT', module: 'Competitions', label: 'Competition published (to students / parents)', to: 'Students who can enter & parents', student: true, title: '{{competition_name}} on {{start_date}}',
    body: 'You can take part in: {{categories}} · Ask your master to register you before {{registration_close}}', fields: cmp },
  { code: 'CMP_REGISTERED', module: 'Competitions', label: 'Student registered', to: 'Student & parents', student: true, title: '{{student_name}} registered for {{competition_name}}',
    body: 'Category: {{category}} · {{start_date}} · Fee: {{fee}}', fields: [...cmp, F('category', 'Category', 'Boys – Below 10'), F('fee', 'Fee', '₹300')] },
  { code: 'CMP_RESULT', module: 'Competitions', label: 'Competition result', to: 'Participants & parents', student: true, title: '{{student_name}}: {{position}} in {{category}}',
    body: '{{competition_name}} · Congratulations!', fields: [...cmp, F('category', 'Category', 'Boys – Below 10'), F('position', 'Position', '1st – Winner')] },
  // ---------------- calendar
  { code: 'CAL_HOLIDAY', module: 'Calendar', label: 'Holiday declared', to: 'Staff, students & parents it is for', title: 'Holiday declared: {{event_title}} – {{when}}',
    body: '{{when}} · at {{location}} · For: {{for}} · {{holiday_note}} · {{description}}', fields: cal },
  { code: 'CAL_NEW', module: 'Calendar', label: 'New event', to: 'Staff, students & parents it is for', title: 'New {{event_type_lower}}: {{event_title}} – {{when}}',
    body: '{{when}} · at {{location}} · For: {{for}} · {{description}}', fields: cal },
  { code: 'CAL_UPDATED', module: 'Calendar', label: 'Event / holiday changed', to: 'Staff, students & parents it is for', title: 'Changed: {{name}} ({{when}})',
    body: '{{when}} · at {{location}} · For: {{for}} · {{holiday_note}} · {{description}}', fields: cal },
  { code: 'CAL_CANCELLED', module: 'Calendar', label: 'Event / holiday cancelled', to: 'Staff, students & parents it is for', title: 'Cancelled: {{name}} ({{date}})',
    body: '{{when}} · at {{location}} · For: {{for}} · {{description}}', fields: cal },
  { code: 'CAL_REMINDER', module: 'Calendar', label: 'Event / holiday reminder', to: 'Staff, students & parents it is for', title: '{{days_label}}: {{name}}',
    body: '{{when}} · at {{location}} · For: {{for}} · {{holiday_note}} · {{description}}', fields: [F('days_label', 'Today / Tomorrow / In N days', 'Tomorrow'), ...cal] },
  // ---------------- approvals
  { code: 'APPROVAL_NEEDED', module: 'Approvals', label: 'Approval needed', to: 'Approver', title: 'Approval needed: {{request_title}}', body: '{{summary}}', fields: appr },
  { code: 'APPROVAL_REASSIGNED', module: 'Approvals', label: 'Approval reassigned to you', to: 'New approver', title: 'Approval needed: {{request_title}}', body: 'Reassigned to you by {{actor}} · {{comments}}', fields: [...appr, F('comments', 'Comments', 'Please check')] },
  { code: 'APPROVED', module: 'Approvals', label: 'Request approved', to: 'Requester', title: 'Approved: {{request_title}}', body: '{{message}}', fields: [...appr, F('message', 'Message', 'Approved – all the best')] },
  { code: 'REJECTED', module: 'Approvals', label: 'Request rejected', to: 'Requester', title: 'Rejected: {{request_title}}', body: '{{comments}}', fields: [...appr, F('comments', 'Comments', 'Not this week')] },
  // ---------------- item requests & stock
  { code: 'ITEM_APPROVED_DESK', module: 'Item Requests', label: 'Approved – hand over (to item desk)', to: 'Item / store incharges', title: 'Approved – hand over {{request_number}}', body: '{{request_type}} of {{staff_name}}: {{items}}', fields: item },
  { code: 'ITEM_APPROVED_STAFF', module: 'Item Requests', label: 'Approved (to staff)', to: 'Requesting staff', title: '{{request_number}} approved', body: 'Collect the items from the item / store incharge.', fields: item },
  { code: 'ITEM_HANDED_OVER', module: 'Item Requests', label: 'Items handed over', to: 'Requesting staff', title: '{{request_number}}: items handed over to you', body: '{{instructions}}', fields: [...item, F('instructions', 'What to do next', 'Surrender them to the item incharge by 20/12/2026.')] },
  { code: 'ITEM_SURRENDERED', module: 'Item Requests', label: 'Items surrendered', to: 'Requesting staff', title: '{{request_number}}: {{status_text}}', body: '{{details}}', fields: [...item, F('status_text', 'Status', 'all items surrendered – closed'), F('details', 'Details', 'Stick: 2 back')] },
  { code: 'ITEM_REMINDER', module: 'Item Requests', label: 'Surrender reminder', to: 'Requesting staff', title: 'Reminder: surrender {{request_number}} {{days_label}}', body: '{{items}} – due back on {{to_date}}. Hand them to the item / store incharge.', fields: [...item, F('days_label', 'today / in N day(s)', 'in 2 day(s)')] },
  { code: 'ITEM_OVERDUE_STAFF', module: 'Item Requests', label: 'Overdue (to staff)', to: 'Requesting staff', title: 'Overdue: surrender {{request_number}}', body: '{{items}} – was due on {{to_date}} ({{days_overdue}} day(s) overdue).', fields: [...item, F('days_overdue', 'Days overdue', '3')] },
  { code: 'ITEM_OVERDUE_DESK', module: 'Item Requests', label: 'Overdue (to item desk)', to: 'Item / store incharges', title: 'Overdue Item Pass {{request_number}}', body: '{{items}} – was due on {{to_date}} ({{days_overdue}} day(s) overdue).', fields: [...item, F('days_overdue', 'Days overdue', '3')] },
  { code: 'ITEM_EXTENDED', module: 'Item Requests', label: 'Item pass extended', to: 'Requesting staff', title: '{{request_number}} extended to {{new_to_date}}', body: '', fields: [...item, F('new_to_date', 'New due date', '27/12/2026')] },
  { code: 'LOW_STOCK', module: 'Item Requests', label: 'Low stock alert', to: 'Item / store incharges', title: 'Low stock at {{branch}}: {{items}}', body: '{{details}}', fields: [F('branch', 'Branch / business unit', 'Madurai'), F('items', 'Items', 'Stick, Belt'), F('details', 'Stock details', 'Stick: 2 left (reorder level 5)')] },
  // ---------------- finance
  { code: 'CASH_CONFIRM', module: 'Finance', label: 'Confirm cash handover', to: 'Person receiving the cash', title: 'Confirm cash ₹{{amount}} from {{actor}}', body: '{{remarks}}', fields: [F('amount', 'Amount', '5000'), F('date', 'Handover date', '16/12/2026'), F('remarks', 'Remarks', 'Handed over on 16/12/2026')] },
  { code: 'CASH_RESULT', module: 'Finance', label: 'Cash handover confirmed / rejected', to: 'Person handing over', title: 'Cash handover ₹{{amount}} {{status}} by {{actor}}', body: '{{note}}', fields: [F('amount', 'Amount', '5000'), F('status', 'confirmed / rejected', 'confirmed'), F('note', 'Note', 'Received')] },
  // ---------------- other
  { code: 'PUSH_TEST', module: 'Other', label: 'Test notification', to: 'The person testing', title: 'Test notification', body: 'Notifications are working on {{devices}} device(s).', fields: [F('devices', 'Devices', '2')] },
];

export const defOf = (code: string) => NOTIFICATIONS.find((n) => n.code === code);
export const fieldsOf = (d: NDef) => [...d.fields, ...(d.student ? STUDENT_FIELDS.filter((s) => !d.fields.some((f) => f.key === s.key)) : []), ...COMMON_FIELDS];

/** Fill in {{field}}s; drop " · " parts whose fields are all empty; tidy spaces. */
export function renderTemplate(tpl: string, vals: Record<string, unknown>) {
  const val = (k: string) => { const v = vals[k]; return v === null || v === undefined ? '' : String(v); };
  const parts = tpl.split(' · ').map((part) => {
    const keys = [...part.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]);
    if (keys.length && keys.every((k) => val(k).trim() === '')) return null;
    return part.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => val(k));
  }).filter((p): p is string => p !== null && p.trim() !== '');
  return parts.join(' · ').replace(/[ \t]{2,}/g, ' ').trim();
}

export const usesAny = (tpls: string[], keys: string[]) => tpls.some((t) => keys.some((k) => new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`).test(t)));
