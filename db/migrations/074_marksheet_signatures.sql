-- Digital signatures for marksheets (e.g. Director of Examination): placed on a template like any other box.
create table if not exists marksheet_signature (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  name          text not null,
  title         text,
  mime          text not null,
  data          bytea not null,
  created_by    text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now()
);
