-- Exam report: the extra columns chosen for an exam.
alter table exam add column if not exists report_fields text[] not null default '{}';

-- Progress cards: a template of sections; cards made per class / section and published by the incharge.
create table if not exists progress_template (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  name          text not null,
  description   text,
  active_flag   text not null default 'Y' check (active_flag in ('Y', 'N')),
  created_by    text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now()
);
create table if not exists progress_template_section (
  id           bigint primary key default nextval('erp_id_seq'),
  template_id  bigint not null references progress_template(id) on delete cascade,
  seq          int not null default 10,
  section_type text not null check (section_type in ('EXAM_RESULTS', 'ATTENDANCE', 'REMARKS', 'TEXT')),
  title        text not null,
  config       jsonb not null default '{}'::jsonb
);
create table if not exists progress_card_batch (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  template_id   bigint not null references progress_template(id),
  title         text not null,
  academic_year_id bigint references academic_year(id),
  class_id      bigint not null references class(id),
  section_id    bigint references section(id),
  period_from   date not null,
  period_to     date not null,
  exam_ids      bigint[] not null default '{}',
  status_code   text not null default 'DRAFT' check (status_code in ('DRAFT', 'PUBLISHED')),
  published_by  text, published_at timestamptz,
  created_by    text, creation_date timestamptz not null default now(),
  check (period_to >= period_from)
);
create table if not exists progress_card (
  id         bigint primary key default nextval('erp_id_seq'),
  batch_id   bigint not null references progress_card_batch(id) on delete cascade,
  person_id  bigint not null references person(id) on delete cascade,
  remarks    jsonb not null default '{}'::jsonb,   -- section id → text written by the staff
  snapshot   jsonb,                               -- the card as published (exam results, attendance)
  unique (batch_id, person_id)
);
