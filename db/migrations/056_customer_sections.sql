-- Customer page in sections: basic details, tax details, addresses, contact persons, documents, remarks.
alter table customer add column if not exists company_name text;
alter table customer add column if not exists currency_code text not null default 'INR';
alter table customer add column if not exists language_code text not null default 'EN';
alter table customer add column if not exists gst_treatment text not null default 'UNREGISTERED';   -- REGISTERED / UNREGISTERED / OVERSEAS
alter table customer add column if not exists tax_preference text not null default 'TAXABLE';     -- TAXABLE / EXEMPT
alter table customer add column if not exists gst_tds_flag text not null default 'N';
alter table customer add column if not exists payment_terms_code text not null default 'DUE_ON_RECEIPT'; -- DUE_ON_RECEIPT / END_OF_MONTH / END_OF_NEXT_MONTH / NET
alter table customer add column if not exists billing_attention text;
alter table customer add column if not exists billing_country text default 'IN';
alter table customer add column if not exists billing_state text;
alter table customer add column if not exists billing_phone text;
alter table customer add column if not exists billing_address2 text;
alter table customer add column if not exists shipping_attention text;
alter table customer add column if not exists shipping_address text;
alter table customer add column if not exists shipping_address2 text;
alter table customer add column if not exists shipping_city text;
alter table customer add column if not exists shipping_state text;
alter table customer add column if not exists shipping_pincode text;
alter table customer add column if not exists shipping_country text default 'IN';
alter table customer add column if not exists shipping_phone text;

create table if not exists customer_contact (
  id          bigint primary key default nextval('erp_id_seq'),
  customer_id bigint not null references customer(id) on delete cascade,
  title_code  text,
  first_name  text not null,
  last_name   text,
  email       text,
  work_phone  text,
  mobile      text,
  seq         int not null default 1
);
create table if not exists customer_document (
  id          bigint primary key default nextval('erp_id_seq'),
  customer_id bigint not null references customer(id) on delete cascade,
  file_name   text, mime text not null, data bytea not null,
  created_by text, creation_date timestamptz not null default now()
);

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'LANGUAGE', 'Language', 'Language a customer prefers for communication.', 'FINANCE', 'EXTENSIBLE', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'LANGUAGE');
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select 'LANGUAGE', v.c, v.m, v.s, 'Y', 'MIGRATION'
from (values ('EN', 'English', 10), ('TA', 'Tamil', 20), ('HI', 'Hindi', 30), ('TE', 'Telugu', 40), ('ML', 'Malayalam', 50), ('KN', 'Kannada', 60)) v(c, m, s)
where not exists (select 1 from lookup_value x where x.lookup_type = 'LANGUAGE' and x.lookup_code = v.c);

-- existing data: type Company → Business keeps COMPANY; legal name → company name, display name = trade name or name
update customer set company_name = name, name = coalesce(nullif(trade_name, ''), name) where customer_type = 'COMPANY' and company_name is null;
update customer set gst_treatment = case when gst_registered = 'Y' then 'REGISTERED' else 'UNREGISTERED' end where gst_treatment = 'UNREGISTERED' and gst_registered = 'Y';
update customer set payment_terms_code = case when credit_days > 0 then 'NET' else 'DUE_ON_RECEIPT' end where payment_terms_code = 'DUE_ON_RECEIPT' and credit_days is not null;
update customer set billing_state = state_code where billing_state is null and address is not null;
insert into customer_contact (customer_id, first_name, email, work_phone, seq)
select id, contact_person, email, phone, 1 from customer c where coalesce(contact_person, '') <> '' and not exists (select 1 from customer_contact x where x.customer_id = c.id);
