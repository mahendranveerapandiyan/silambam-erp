-- In-app notifications (bell), FYI rules in Approval Rules, and which student sections staff may change.

create table if not exists notification (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  user_id bigint not null references user_account(id) on delete cascade,
  category text not null default 'FYI',     -- FYI, APPROVAL, INFO
  title text not null,
  body text,
  link text,
  actor text,                               -- who caused it
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notification_user_idx on notification(user_id, read_at, created_at desc);

-- staff (non-administrators) may change these sections of a student: PERSONAL, CONTACTS, IDENTIFICATION, PHOTO, ASSIGNMENT, AOR ('' = none)
alter table enterprise add column if not exists staff_student_edit text not null default 'PERSONAL';

-- Approval Rules: FYI outcome, new processes, recipient type and conditions
insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'STUDENT_CHANGE_AREA', 'Student Change Area', 'Which part of a student record was changed (FYI rules).', 'SYSTEM', 'SYSTEM', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'STUDENT_CHANGE_AREA');
insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'APPROVAL_OUTCOME', 'Approval Outcome', 'What a matching approval rule does.', 'SYSTEM', 'SYSTEM', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'APPROVAL_OUTCOME');
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, tag, system_flag, created_by)
select v.t, v.c, v.m, v.s, v.tag, 'Y', 'MIGRATION' from (values
  ('APPROVAL_OUTCOME', 'FYI', 'Notify only (FYI) – the people in the steps below get a notification', 30, null),
  ('APPROVAL_PROCESS', 'STUDENT_ADDED', 'Student Added (FYI)', 40, null),
  ('APPROVAL_PROCESS', 'STUDENT_UPDATED', 'Student Details Changed (FYI)', 50, null),
  ('APPROVER_TYPE', 'CLASS_INCHARGE', 'Class incharge of the student', 60, null),
  ('APPROVAL_ATTRIBUTE', 'ACTOR_ROLE', 'Changed by (role)', 90, 'STUDENT_ADDED,STUDENT_UPDATED'),
  ('APPROVAL_ATTRIBUTE', 'CHANGE_AREA', 'Part of the student record changed', 91, 'STUDENT_UPDATED'),
  ('STUDENT_CHANGE_AREA', 'PERSONAL', 'Personal details', 10, null),
  ('STUDENT_CHANGE_AREA', 'CONTACTS', 'Parents / contacts', 20, null),
  ('STUDENT_CHANGE_AREA', 'IDENTIFICATION', 'Identification', 30, null),
  ('STUDENT_CHANGE_AREA', 'PHOTO', 'Photo / QR code', 40, null),
  ('STUDENT_CHANGE_AREA', 'ASSIGNMENT', 'Assignment (class, grade, status, fees on the assignment)', 50, null),
  ('STUDENT_CHANGE_AREA', 'AOR', 'Responsibilities', 60, null)) v(t, c, m, s, tag)
where exists (select 1 from lookup_type where lookup_type = v.t)
  and not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);
-- the existing placement conditions also apply to the new processes
update lookup_value set tag = tag || ',STUDENT_ADDED,STUDENT_UPDATED'
where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code in ('BUSINESS_UNIT', 'BRANCH', 'CLASS', 'SECTION', 'STUDENT_GRADE', 'ACADEMIC_YEAR') and tag not like '%STUDENT_ADDED%';

-- default FYI rules: staff / incharges changing students → administrators and the class incharge; anyone else → the class incharge
create or replace function seed_fyi_rules(eid bigint) returns void language plpgsql as $$
declare p text; r1 bigint; r2 bigint;
begin
  foreach p in array array['STUDENT_ADDED', 'STUDENT_UPDATED'] loop
    if exists (select 1 from approval_rule where enterprise_id = eid and process_code = p) then continue; end if;
    insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
      values (eid, p, 'Changed by staff → tell administrators', 'A class incharge or staff member adds / changes a student: administrators and the class incharge get an FYI.', 10, 'FYI', 'SYSTEM') returning id into r1;
    insert into approval_rule_condition (rule_id, attribute_code, operator_code, value_text) values (r1, 'ACTOR_ROLE', 'IN', 'INCHARGE,STAFF');
    insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r1, 1, 'ROLE', 'ADMIN', 'ALL'), (r1, 2, 'CLASS_INCHARGE', '-', 'ALL');
    insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
      values (eid, p, 'Anyone else → tell the class incharge', 'An administrator (or anyone else) adds / changes a student: the class incharge gets an FYI.', 20, 'FYI', 'SYSTEM') returning id into r2;
    insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r2, 1, 'CLASS_INCHARGE', '-', 'ALL');
  end loop;
end $$;
select seed_fyi_rules(id) from enterprise;
