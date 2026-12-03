-- Finance: credit purchases + supplier payments, cash handover, attachments, expense approval, month lock.

-- 1. credit purchases and supplier payments
alter table supplier add column if not exists credit_days int;
alter table finance_txn add column if not exists payment_status text not null default 'PAID';   -- PAID / CREDIT (inventory purchases)
alter table finance_txn add column if not exists due_date date;
create table if not exists supplier_payment (
  id               bigint primary key default nextval('erp_id_seq'),
  enterprise_id    bigint not null references enterprise(id),
  supplier_id      bigint not null references supplier(id),
  business_unit_id bigint references business_unit(id),
  payment_date     date not null,
  amount           numeric(12,2) not null check (amount > 0),
  payment_mode_code text not null,
  reference        text,
  remarks          text,
  created_by text, creation_date timestamptz not null default now()
);
create index if not exists supplier_payment_supplier_idx on supplier_payment (supplier_id);

-- 2. cash handed over by collectors to the office
create table if not exists cash_handover (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  from_user_id  bigint not null references user_account(id),
  to_user_id    bigint not null references user_account(id),
  handover_date date not null,
  amount        numeric(12,2) not null check (amount > 0),
  remarks       text,
  status_code   text not null default 'PENDING',     -- PENDING / CONFIRMED / REJECTED
  decided_at    timestamptz, decision_note text,
  created_by text, creation_date timestamptz not null default now()
);
create index if not exists cash_handover_users_idx on cash_handover (from_user_id, to_user_id, status_code);

-- 3. bills / receipts attached to finance entries
create table if not exists finance_attachment (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  finance_txn_id bigint references finance_txn(id) on delete cascade,
  supplier_payment_id bigint references supplier_payment(id) on delete cascade,
  file_name     text, mime text not null, data bytea not null,
  created_by text, creation_date timestamptz not null default now()
);

-- 4. expense approval (Approval Rules › Expense)
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.t, v.c, v.m, v.s, 'Y', 'MIGRATION'
from (values ('APPROVAL_PROCESS', 'EXPENSE', 'Expense', 80)) v(t, c, m, s)
where exists (select 1 from lookup_type where lookup_type = v.t)
  and not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);
insert into lookup_value (lookup_type, lookup_code, meaning, tag, display_seq, system_flag, created_by)
select 'APPROVAL_ATTRIBUTE', 'EXPENSE_CATEGORY', 'Expense Category', 'EXPENSE', 60, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'APPROVAL_ATTRIBUTE')
  and not exists (select 1 from lookup_value where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code = 'EXPENSE_CATEGORY');
update lookup_value set tag = tag || ',EXPENSE'
where lookup_type = 'APPROVAL_ATTRIBUTE' and lookup_code in ('AMOUNT', 'BUSINESS_UNIT') and tag not like '%EXPENSE%' and tag not like '%EXPENSE_%' ;
create or replace function seed_expense_rule(eid bigint) returns void language plpgsql as $$
declare r bigint;
begin
  if exists (select 1 from approval_rule where enterprise_id = eid and process_code = 'EXPENSE') then return; end if;
  insert into approval_rule (enterprise_id, process_code, name, description, priority, outcome_code, created_by)
    values (eid, 'EXPENSE', 'Expenses of ₹5,000 or more → Administrator', 'Bigger expenses wait for an Administrator before they count in Finance. Smaller ones need no approval.', 10, 'APPROVAL', 'SYSTEM') returning id into r;
  insert into approval_rule_condition (rule_id, attribute_code, operator_code, value_text) values (r, 'AMOUNT', 'GE', '5000');
  insert into approval_rule_step (rule_id, step_no, approver_type, approver_ref, approval_mode) values (r, 1, 'ROLE', 'ADMIN', 'ANY');
end $$;
select seed_expense_rule(id) from enterprise;

-- 6. month lock
alter table enterprise add column if not exists finance_locked_until date;
