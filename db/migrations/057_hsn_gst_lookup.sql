-- HSN / SAC codes on items, purchase lines and sales; GSTIN lookup settings.
alter table item add column if not exists hsn_code text;
alter table stock_txn add column if not exists hsn_code text;
alter table enterprise add column if not exists gst_lookup_url text;   -- e.g. https://sheet.gstincheck.co.in/check/{key}/{gstin}
alter table enterprise add column if not exists gst_lookup_key text;
