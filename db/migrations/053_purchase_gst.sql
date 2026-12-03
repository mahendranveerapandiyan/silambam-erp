-- GST on inventory purchase bills.
--   Each line (stock_txn RECEIPT of the purchase) keeps its cost before GST, the GST rate and amount;
--   unit_price stays the cost paid per unit including GST (stock value, returns).
--   The bill (finance_txn) keeps the taxable value and CGST / SGST or IGST; amount = taxable + GST.
alter table stock_txn add column if not exists base_cost numeric(12,2);
alter table stock_txn add column if not exists gst_rate numeric(5,2);
alter table stock_txn add column if not exists gst_amount numeric(12,2);
alter table finance_txn add column if not exists gst_type text;            -- CGST_SGST / IGST
alter table finance_txn add column if not exists taxable_amount numeric(12,2);
alter table finance_txn add column if not exists cgst_amount numeric(12,2);
alter table finance_txn add column if not exists sgst_amount numeric(12,2);
alter table finance_txn add column if not exists igst_amount numeric(12,2);
update finance_txn set taxable_amount = amount, cgst_amount = 0, sgst_amount = 0, igst_amount = 0
where category_code = 'INVENTORY_PURCHASE' and taxable_amount is null;
