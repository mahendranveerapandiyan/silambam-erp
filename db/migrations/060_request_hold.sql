-- Item requests hold their stock from the moment they are raised (released again on rejection / cancellation;
-- turned into the hand-over issue when the items are handed over).
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select 'STOCK_TXN_TYPE', 'REQUEST_HOLD', 'Held for item request', 55, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'STOCK_TXN_TYPE')
  and not exists (select 1 from lookup_value where lookup_type = 'STOCK_TXN_TYPE' and lookup_code = 'REQUEST_HOLD');
