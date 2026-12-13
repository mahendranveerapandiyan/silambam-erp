-- Bulk upload (Excel) and mass actions on students / staff: the rows checked, then the results.
create table if not exists bulk_job (
  id                 bigint primary key default nextval('erp_id_seq'),
  enterprise_id      bigint not null references enterprise(id),
  person_kind        text not null check (person_kind in ('STUDENT', 'STAFF')),
  job_type           text not null check (job_type in ('UPLOAD', 'MASS')),
  title              text not null,
  status_code        text not null default 'CHECKED' check (status_code in ('CHECKED', 'DONE')),
  rows               jsonb not null default '[]'::jsonb,
  results            jsonb,
  created_by         text, created_by_user_id bigint, creation_date timestamptz not null default now(),
  finished_at        timestamptz
);
create index if not exists bulk_job_ent on bulk_job (enterprise_id, person_kind, creation_date desc);
