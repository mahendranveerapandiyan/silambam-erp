-- Item Request enhancements: charging internal purchases, pass extensions, item condition + photos,
-- low-stock alerts (no table needed), items with staff (no table needed), reports (no table needed).

-- 1. charging an internal purchase at hand-over: PAID (income in Finance) or FREE (internal use)
alter table enterprise add column if not exists item_purchase_charge text not null default 'PAID';
alter table item_request add column if not exists charge_mode text;            -- PAID / FREE
alter table item_request add column if not exists charged_amount numeric(12,2);
alter table item_request add column if not exists payment_mode_code text;
alter table item_request add column if not exists finance_txn_id bigint references finance_txn(id) on delete set null;
alter table item_request add column if not exists original_to_date date;       -- before any extension

-- 2. asking for more time on an Item Pass
create table if not exists item_request_extension (
  id                  bigint primary key default nextval('erp_id_seq'),
  request_id          bigint not null references item_request(id) on delete cascade,
  old_to_date         date not null,
  new_to_date         date not null,
  reason              text not null,
  status_code         text not null default 'PENDING',   -- PENDING / APPROVED / REJECTED / CANCELLED
  approval_request_id bigint references approval_request(id) on delete set null,
  requested_by text, requested_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz,
  check (new_to_date > old_to_date)
);

-- 4. condition at hand-over and surrender, and photos
alter table item_request_line add column if not exists issue_condition text;
alter table item_request_line add column if not exists return_condition text;
create table if not exists item_request_photo (
  id bigint primary key default nextval('erp_id_seq'),
  request_id bigint not null references item_request(id) on delete cascade,
  stage text not null,                 -- HANDOVER / SURRENDER
  mime text not null, data bytea not null,
  created_by text, creation_date timestamptz not null default now()
);

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'ITEM_CONDITION', 'Item Condition', 'Condition of an item when handed over and when surrendered (Item Requests).', 'INVENTORY', 'EXTENSIBLE', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'ITEM_CONDITION');
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.t, v.c, v.m, v.s, 'Y', 'MIGRATION'
from (values ('ITEM_CONDITION', 'NEW', 'New', 10), ('ITEM_CONDITION', 'GOOD', 'Good', 20), ('ITEM_CONDITION', 'WORN', 'Worn', 30), ('ITEM_CONDITION', 'DAMAGED', 'Damaged', 40),
             ('APPROVAL_PROCESS', 'ITEM_PASS_EXTEND', 'Item Pass Extension', 75)) v(t, c, m, s)
where exists (select 1 from lookup_type where lookup_type = v.t)
  and not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);
update lookup_value set tag = tag || ',ITEM_PASS_EXTEND'
where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code in ('BUSINESS_UNIT', 'BRANCH') and tag not like '%ITEM_PASS_EXTEND%';

create or replace function seed_item_rules(eid bigint) returns void language plpgsql as $$
declare p text; r bigint;
begin
  foreach p in array array['ITEM_PURCHASE', 'ITEM_PASS', 'ITEM_PASS_EXTEND'] loop
    if exists (select 1 from approval_rule where enterprise_id = eid and process_code = p) then continue; end if;
    insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
      values (eid, p, 'Item / Store Incharge approves', 'Staff item requests go to whoever holds the Item / Store Incharge responsibility; an Administrator when nobody does.', 10, 'APPROVAL', 'SYSTEM') returning id into r;
    insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r, 1, 'AOR', 'ITEM_INCHARGE', 'ANY');
  end loop;
end $$;
select seed_item_rules(id) from enterprise;
