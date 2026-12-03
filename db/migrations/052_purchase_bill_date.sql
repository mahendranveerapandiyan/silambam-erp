-- Inventory purchases: the date on the supplier's bill / invoice (credit due dates count from it).
alter table finance_txn add column if not exists bill_date date;
update finance_txn set bill_date = txn_date where category_code = 'INVENTORY_PURCHASE' and bill_date is null;
