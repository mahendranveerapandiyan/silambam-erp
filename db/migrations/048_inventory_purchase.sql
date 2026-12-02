-- Inventory purchases recorded in Finance: an expense whose lines go straight into stock
-- (stock_txn RECEIPT rows linked by finance_txn_id).
insert into lookup_value (lookup_type, lookup_code, meaning, description, display_seq, system_flag, created_by)
select 'EXPENSE_CATEGORY', 'INVENTORY_PURCHASE', 'Inventory Purchase', 'Items bought for the store – recorded with Finance › Inventory Purchase, which also adds them to stock.', 5, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'EXPENSE_CATEGORY')
  and not exists (select 1 from lookup_value where lookup_type = 'EXPENSE_CATEGORY' and lookup_code = 'INVENTORY_PURCHASE');
alter table finance_txn add column if not exists supplier_name text;
create index if not exists stock_txn_finance_idx on stock_txn (finance_txn_id);
