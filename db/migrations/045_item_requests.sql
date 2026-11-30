-- Item Requests: staff ask for inventory items.
--   Internal Purchase Request (items for sale): request → approval → handed over (stock out)
--   Item Pass (items not for sale): request with from/to dates → approval → handed over (stock out)
--     → reminder before the due date → surrendered to the item incharge (stock back in)
alter table item add column if not exists for_sale_flag text not null default 'Y';

alter table enterprise add column if not exists item_reminder_days int not null default 2;
alter table enterprise add column if not exists item_overdue_reminder_flag text not null default 'Y';
alter table enterprise add column if not exists item_max_pass_days int;

create table if not exists item_request (
  id              bigint primary key default nextval('erp_id_seq'),
  enterprise_id   bigint not null references enterprise(id),
  request_number  text not null,
  request_type    text not null check (request_type in ('PURCHASE', 'PASS')),
  person_id       bigint references person(id) on delete set null,      -- the staff member
  requested_by_user_id bigint references user_account(id) on delete set null,
  business_unit_id bigint references business_unit(id),               -- stock comes from / goes back to here
  reason          text not null,
  from_date       date,
  to_date         date,
  status_code     text not null default 'PENDING',  -- PENDING / APPROVED / REJECTED / CANCELLED / ISSUED / RETURNED / CLOSED
  approval_request_id bigint references approval_request(id) on delete set null,
  decided_by text, decided_at timestamptz, decision_comments text,
  issued_by text, issued_at timestamptz,
  closed_by text, closed_at timestamptz,
  reminder_sent_on date, overdue_reminder_on date,
  created_by text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, request_number),
  check (request_type = 'PURCHASE' or (from_date is not null and to_date is not null and to_date >= from_date))
);
create index if not exists item_request_person_idx on item_request (person_id, status_code);
create index if not exists item_request_status_idx on item_request (enterprise_id, status_code);

create table if not exists item_request_line (
  id           bigint primary key default nextval('erp_id_seq'),
  request_id   bigint not null references item_request(id) on delete cascade,
  item_id      bigint not null references item(id),
  quantity     numeric(12,2) not null check (quantity > 0),
  issued_qty   numeric(12,2) not null default 0,
  returned_qty numeric(12,2) not null default 0,
  lost_qty     numeric(12,2) not null default 0,
  unit_price   numeric(12,2),
  remarks      text
);

create table if not exists item_request_history (
  id bigint primary key default nextval('erp_id_seq'),
  request_id bigint not null references item_request(id) on delete cascade,
  action text not null, by_user text, comments text, at timestamptz not null default now()
);

alter table stock_txn add column if not exists item_request_id bigint references item_request(id) on delete set null;

-- lookups
insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'ITEM_REQUEST_STATUS', 'Item Request Status', 'Status of a staff item request.', 'INVENTORY', 'SYSTEM', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'ITEM_REQUEST_STATUS');
insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'ITEM_REQUEST_TYPE', 'Item Request Type', 'Internal Purchase Request (items for sale) or Item Pass (items lent and returned).', 'INVENTORY', 'SYSTEM', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'ITEM_REQUEST_TYPE');
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.t, v.c, v.m, v.s, 'Y', 'MIGRATION'
from (values
  ('ITEM_REQUEST_TYPE', 'PURCHASE', 'Internal Purchase Request', 10), ('ITEM_REQUEST_TYPE', 'PASS', 'Item Pass', 20),
  ('ITEM_REQUEST_STATUS', 'PENDING', 'Waiting for approval', 10), ('ITEM_REQUEST_STATUS', 'APPROVED', 'Approved – to hand over', 20),
  ('ITEM_REQUEST_STATUS', 'REJECTED', 'Rejected', 30), ('ITEM_REQUEST_STATUS', 'CANCELLED', 'Cancelled', 40),
  ('ITEM_REQUEST_STATUS', 'ISSUED', 'Handed over', 50), ('ITEM_REQUEST_STATUS', 'RETURNED', 'Surrendered', 60), ('ITEM_REQUEST_STATUS', 'CLOSED', 'Closed', 70),
  ('STOCK_TXN_TYPE', 'INTERNAL_ISSUE', 'Internal Purchase – Issued', 50), ('STOCK_TXN_TYPE', 'PASS_ISSUE', 'Item Pass – Issued', 60),
  ('STOCK_TXN_TYPE', 'PASS_RETURN', 'Item Pass – Surrendered', 70), ('STOCK_TXN_TYPE', 'PASS_LOST', 'Item Pass – Lost / Damaged', 80),
  ('STAFF_AOR', 'ITEM_INCHARGE', 'Item / Store Incharge', 30),
  ('APPROVAL_PROCESS', 'ITEM_PURCHASE', 'Internal Purchase Request', 60), ('APPROVAL_PROCESS', 'ITEM_PASS', 'Item Pass', 70)) v(t, c, m, s)
where exists (select 1 from lookup_type where lookup_type = v.t)
  and not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);

-- rule conditions: business unit / branch of the requester
update lookup_value set tag = tag || ',ITEM_PURCHASE,ITEM_PASS'
where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code in ('BUSINESS_UNIT', 'BRANCH') and tag not like '%ITEM_PASS%';

-- default rules: the Item / Store Incharge approves (an Administrator when nobody holds that responsibility)
create or replace function seed_item_rules(eid bigint) returns void language plpgsql as $$
declare p text; r bigint;
begin
  foreach p in array array['ITEM_PURCHASE', 'ITEM_PASS'] loop
    if exists (select 1 from approval_rule where enterprise_id = eid and process_code = p) then continue; end if;
    insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
      values (eid, p, 'Item / Store Incharge approves', 'Staff item requests go to whoever holds the Item / Store Incharge responsibility; an Administrator when nobody does.', 10, 'APPROVAL', 'SYSTEM') returning id into r;
    insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r, 1, 'AOR', 'ITEM_INCHARGE', 'ANY');
  end loop;
end $$;
select seed_item_rules(id) from enterprise;
