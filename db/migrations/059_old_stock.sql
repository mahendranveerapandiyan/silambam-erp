-- Old / opening stock added without a purchase (Inventory Purchase › Old stock addition).
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select 'STOCK_TXN_TYPE', 'OPENING', 'Old / opening stock', 5, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'STOCK_TXN_TYPE')
  and not exists (select 1 from lookup_value where lookup_type = 'STOCK_TXN_TYPE' and lookup_code = 'OPENING');
