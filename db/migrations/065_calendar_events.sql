-- Calendar: holidays and events for the whole enterprise or chosen business units / branches / classes / sections.
create table if not exists calendar_event (
  id                 bigint primary key default nextval('erp_id_seq'),
  enterprise_id      bigint not null references enterprise(id),
  title              text not null,
  event_type_code    text not null,                 -- CALENDAR_EVENT_TYPE (tag HOLIDAY = no classes)
  start_date         date not null,
  end_date           date not null,
  start_time         time,
  end_time           time,
  location           text,
  description        text,
  notify_staff       text not null default 'Y' check (notify_staff in ('Y', 'N')),
  notify_students    text not null default 'Y' check (notify_students in ('Y', 'N')),
  notify_parents     text not null default 'Y' check (notify_parents in ('Y', 'N')),
  remind_days_before int not null default 1,        -- 0 = no reminder
  reminder_sent_on   date,
  status_code        text not null default 'ACTIVE' check (status_code in ('ACTIVE', 'CANCELLED')),
  notified_count     int not null default 0,
  last_notified_at   timestamptz,
  created_by         text, created_by_user_id bigint, creation_date timestamptz not null default now(),
  last_updated_by    text, last_update_date timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists calendar_event_dates on calendar_event (enterprise_id, start_date, end_date);

-- no rows = the whole enterprise
create table if not exists calendar_event_target (
  event_id    bigint not null references calendar_event(id) on delete cascade,
  target_type text not null check (target_type in ('BUSINESS_UNIT', 'BRANCH', 'CLASS', 'SECTION')),
  target_id   bigint not null,
  primary key (event_id, target_type, target_id)
);

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'CALENDAR_EVENT_TYPE', 'Calendar Event Type', 'Kinds of calendar entries. Tag HOLIDAY = no classes that day (attendance is not taken).', 'ACADEMIC', 'EXTENSIBLE', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'CALENDAR_EVENT_TYPE');
insert into lookup_value (lookup_type, lookup_code, meaning, tag, display_seq, system_flag, created_by)
select 'CALENDAR_EVENT_TYPE', v.c, v.m, v.t, v.s, v.sys, 'MIGRATION'
from (values ('HOLIDAY', 'Holiday', 'HOLIDAY', 10, 'Y'), ('EVENT', 'Event', null, 20, 'N'), ('COMPETITION', 'Competition / Tournament', null, 30, 'N'),
             ('EXAM', 'Exam / Grading', null, 40, 'N'), ('PARENTS_MEETING', 'Parents Meeting', null, 50, 'N'), ('STAFF_MEETING', 'Staff Meeting', null, 60, 'N'),
             ('CELEBRATION', 'Celebration', null, 70, 'N'), ('OTHER', 'Other', null, 90, 'N')) v(c, m, t, s, sys)
where not exists (select 1 from lookup_value x where x.lookup_type = 'CALENDAR_EVENT_TYPE' and x.lookup_code = v.c);
