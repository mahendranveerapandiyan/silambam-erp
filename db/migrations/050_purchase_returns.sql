-- Purchase returns: items from an inventory purchase go back to the supplier.
-- Stock leaves the business unit; the supplier refunds (income in Finance) or gives a credit note.
create table if not exists purchase_return (
  id               bigint primary key default nextval('erp_id_seq'),
  enterprise_id    bigint not null references enterprise(id),
  return_number    text not null,
  purchase_txn_id  bigint not null references finance_txn(id),
  supplier_id      bigint references supplier(id),
  business_unit_id bigint not null references business_unit(id),
  return_date      date not null,
  reason_code      text not null,
  remarks          text,
  settlement_code  text not null check (settlement_code in ('REFUND', 'CREDIT')),
  payment_mode_code text,
  amount           numeric(12,2) not null check (amount > 0),
  refund_txn_id    bigint references finance_txn(id) on delete set null,
  created_by text, creation_date timestamptz not null default now(),
  unique (enterprise_id, return_number)
);
create table if not exists purchase_return_line (
  id         bigint primary key default nextval('erp_id_seq'),
  return_id  bigint not null references purchase_return(id) on delete cascade,
  item_id    bigint not null references item(id),
  quantity   numeric(12,2) not null check (quantity > 0),
  unit_cost  numeric(12,2) not null
);
alter table stock_txn add column if not exists purchase_return_id bigint references purchase_return(id) on delete cascade;

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'PURCHASE_RETURN_REASON', 'Purchase Return Reason', 'Why items are sent back to the supplier.', 'FINANCE', 'EXTENSIBLE', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'PURCHASE_RETURN_REASON');
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.t, v.c, v.m, v.s, 'Y', 'MIGRATION'
from (values ('PURCHASE_RETURN_REASON', 'DAMAGED', 'Damaged / defective', 10), ('PURCHASE_RETURN_REASON', 'WRONG_ITEM', 'Wrong item or size', 20),
             ('PURCHASE_RETURN_REASON', 'QUALITY', 'Poor quality', 30), ('PURCHASE_RETURN_REASON', 'EXCESS', 'Ordered too many', 40), ('PURCHASE_RETURN_REASON', 'OTHER', 'Other', 90),
             ('STOCK_TXN_TYPE', 'PURCHASE_RETURN', 'Purchase Return', 90),
             ('INCOME_CATEGORY', 'PURCHASE_RETURN', 'Purchase Return Refund', 90)) v(t, c, m, s)
where exists (select 1 from lookup_type where lookup_type = v.t)
  and not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);
