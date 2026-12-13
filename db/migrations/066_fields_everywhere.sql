-- Additional fields on more pages, and page-wise mandatory field settings.
alter table customer        add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table item            add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table calendar_event  add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table finance_txn     add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table item_request    add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table staff_separation add column if not exists attributes jsonb not null default '{}'::jsonb;

-- Configuration › Mandatory Fields: a field of a page made mandatory (Y) or optional (N)
create table if not exists field_rule (
  enterprise_id bigint not null references enterprise(id),
  page_code     text not null,
  field_name    text not null,
  required_flag text not null check (required_flag in ('Y', 'N')),
  last_updated_by text, last_update_date timestamptz not null default now(),
  primary key (enterprise_id, page_code, field_name)
);
