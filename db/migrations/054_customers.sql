-- Customers (Finance › Customers): individuals and companies, with GST details, chosen on sales.
create table if not exists customer (
  id               bigint primary key default nextval('erp_id_seq'),
  enterprise_id    bigint not null references enterprise(id),
  code             text not null,
  customer_type    text not null check (customer_type in ('INDIVIDUAL', 'COMPANY')),
  name             text not null,               -- individual's name / company's registered (legal) name
  trade_name       text,
  contact_person   text,
  phone            text,
  email            text,
  gst_registered   text not null default 'N',   -- Y = B2B (has a GSTIN), N = B2C / unregistered
  gstin            text,
  pan              text,
  constitution     text,
  state_code       text,                        -- place of supply
  address          text,
  city             text,
  pincode          text,
  notes            text,
  active_flag      text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, code)
);
create unique index if not exists customer_gstin_u on customer (enterprise_id, gstin) where gstin is not null;
create index if not exists customer_phone_idx on customer (enterprise_id, phone);
alter table stock_txn add column if not exists customer_id bigint references customer(id);
alter table finance_txn add column if not exists customer_id bigint references customer(id);
alter table enterprise add column if not exists gst_state_code text;   -- the school's own state (same-state / other-state sales)

insert into structure_code_rule (enterprise_id, entity_key, method_code, prefix, separator, digits, start_no, last_updated_by)
select e.id, 'customers', 'AUTO', 'CUS', '-', 4, 1, 'MIGRATION' from enterprise e
where not exists (select 1 from structure_code_rule r where r.enterprise_id = e.id and r.entity_key = 'customers');
