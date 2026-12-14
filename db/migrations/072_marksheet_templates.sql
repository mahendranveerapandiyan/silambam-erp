-- Marksheet templates: an uploaded page design (the printed marksheet) with the
-- student's details, the subject table and the totals placed on it.
create table if not exists marksheet_template (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  name          text not null,
  description   text,
  bg_mime       text,
  bg_data       bytea,
  bg_width      int,
  bg_height     int,
  elements      jsonb not null default '[]'::jsonb,
  serial_prefix text,
  serial_next   int not null default 1,
  serial_pad    int not null default 4,
  default_flag  text not null default 'N' check (default_flag in ('Y', 'N')),
  active_flag   text not null default 'Y' check (active_flag in ('Y', 'N')),
  created_by    text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now()
);

-- One marksheet number per student per exam: reprints keep the same number.
create table if not exists marksheet_issue (
  id           bigint primary key default nextval('erp_id_seq'),
  exam_id      bigint not null references exam(id) on delete cascade,
  candidate_id bigint not null references exam_candidate(id) on delete cascade,
  template_id  bigint references marksheet_template(id) on delete set null,
  serial_no    text not null,
  print_count  int not null default 1,
  issued_by    text, issued_at timestamptz not null default now(),
  last_printed_by text, last_printed_at timestamptz not null default now(),
  unique (candidate_id)
);
create index if not exists marksheet_issue_exam_idx on marksheet_issue(exam_id);

alter table exam add column if not exists marksheet_template_id bigint references marksheet_template(id) on delete set null;
