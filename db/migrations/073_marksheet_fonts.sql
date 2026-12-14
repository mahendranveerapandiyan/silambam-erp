-- Marksheet fonts: a default font per template (each box can use its own) and the school's own uploaded fonts.
alter table marksheet_template add column if not exists font text not null default 'poppins';
create table if not exists marksheet_font (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  name          text not null,
  mime          text not null,
  data          bytea not null,
  created_by    text, creation_date timestamptz not null default now(),
  unique (enterprise_id, name)
);
