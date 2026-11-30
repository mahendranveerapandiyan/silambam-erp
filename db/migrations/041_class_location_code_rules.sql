-- Classes are held at a location.
alter table class_f add column if not exists location_id bigint references location(id);

-- Code generation for structure records (Enterprise page): manual, or automatic with prefix, separator, length and start.
create table if not exists structure_code_rule (
  enterprise_id bigint not null references enterprise(id),
  entity_key text not null,                 -- legal-employers, business-units, branches, classes, sections, jobs, student-grades, staff-grades, departments, positions
  method_code text not null default 'MANUAL' check (method_code in ('MANUAL', 'AUTO')),
  prefix text, separator text, digits int not null default 3 check (digits between 1 and 10),
  start_no int not null default 1 check (start_no >= 0),
  next_no int,                              -- next number to use (null = start)
  last_updated_by text, last_update_date timestamptz not null default now(),
  primary key (enterprise_id, entity_key)
);
