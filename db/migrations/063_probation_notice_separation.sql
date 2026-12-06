-- Probation & notice period on the staff record, resignation (employee) and termination (admin).

alter table assignment add column if not exists probation_period int;
alter table assignment add column if not exists probation_unit text;
alter table assignment add column if not exists probation_end_date date;
alter table assignment add column if not exists notice_period int;
alter table assignment add column if not exists notice_unit text;
do $$ begin
  alter table assignment add constraint assignment_probation_unit_chk check (probation_unit in ('DAYS', 'MONTHS'));
  alter table assignment add constraint assignment_notice_unit_chk check (notice_unit in ('DAYS', 'MONTHS'));
exception when duplicate_object then null; end $$;

create table if not exists staff_separation (
  id                  bigint primary key default nextval('erp_id_seq'),
  enterprise_id       bigint not null references enterprise(id),
  person_id           bigint not null references person(id) on delete cascade,
  assignment_id       bigint not null references assignment(id) on delete cascade,
  separation_type     text not null check (separation_type in ('RESIGNATION', 'TERMINATION')),
  notification_date   date not null,          -- resignation submitted / termination notified
  notice_period       int,
  notice_unit         text check (notice_unit in ('DAYS', 'MONTHS')),
  calculated_lwd      date,                   -- from the notice period
  last_working_date   date not null,          -- as agreed (may differ from the calculated one)
  reason_code         text,                   -- ACTION_REASON (termination reasons)
  rehire_eligible     text check (rehire_eligible in ('Y', 'N')),
  comments            text,
  status_code         text not null default 'PENDING' check (status_code in ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'CANCELLED')),
  approval_request_id bigint,
  action_date         date,                   -- the termination action is effective the day after the last working date
  decided_by          text, decided_at timestamptz,
  created_by          text, creation_date timestamptz not null default now(),
  last_updated_by     text, last_update_date timestamptz not null default now(),
  check (last_working_date >= notification_date)
);
create index if not exists staff_separation_person on staff_separation (person_id, status_code);

-- termination reasons for staff
insert into lookup_value (lookup_type, lookup_code, meaning, tag, parent_code, display_seq, created_by)
select 'ACTION_REASON', v.c, v.m, 'STAFF', 'TERMINATION', v.s, 'MIGRATION'
from (values ('BETTER_OPPORTUNITY', 'Better Opportunity', 200), ('HIGHER_STUDIES', 'Higher Studies', 210), ('POOR_PERFORMANCE', 'Poor Performance', 220),
             ('MISCONDUCT', 'Misconduct', 230), ('END_OF_CONTRACT', 'End of Contract', 240), ('PROBATION_NOT_CLEARED', 'Probation not cleared', 250)) v(c, m, s)
where exists (select 1 from lookup_type where lookup_type = 'ACTION_REASON')
  and not exists (select 1 from lookup_value x where x.lookup_type = 'ACTION_REASON' and x.lookup_code = v.c);

-- resignation approval (Configuration › Approval Rules › Staff Resignation); deactivate the rule to accept resignations without approval
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select 'APPROVAL_PROCESS', 'RESIGNATION', 'Staff Resignation', 85, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'APPROVAL_PROCESS')
  and not exists (select 1 from lookup_value x where x.lookup_type = 'APPROVAL_PROCESS' and x.lookup_code = 'RESIGNATION');
update lookup_value set tag = tag || ',RESIGNATION'
where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code in ('BUSINESS_UNIT', 'BRANCH', 'DEPARTMENT', 'JOB', 'EMPLOYMENT_TYPE') and tag not like '%RESIGNATION%';

create or replace function seed_resignation_rule(eid bigint) returns void language plpgsql as $$
declare r bigint;
begin
  if exists (select 1 from approval_rule where enterprise_id = eid and process_code = 'RESIGNATION') then return; end if;
  insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
    values (eid, 'RESIGNATION', 'Resignation → Manager, then Administrator',
      'A resignation goes to the employee''s manager and then to an Administrator. Deactivate this rule to accept resignations without approval.', 10, 'APPROVAL', 'SYSTEM') returning id into r;
  insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r, 1, 'MANAGER', '1', 'ANY');
  insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r, 2, 'ROLE', 'ADMIN', 'ANY');
end $$;
select seed_resignation_rule(id) from enterprise;
