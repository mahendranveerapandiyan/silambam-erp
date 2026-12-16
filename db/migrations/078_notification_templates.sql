-- Configuration › Notification Messages: the wording of each automatic notification (or turned off).
create table if not exists notification_template (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  code          text not null,
  title_tpl     text not null,
  body_tpl      text not null default '',
  enabled_flag  text not null default 'Y' check (enabled_flag in ('Y', 'N')),
  last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, code)
);
