-- Service / charge lines on inventory purchase bills (delivery, packing, installation …):
-- part of the bill and its GST, but no stock.
create table if not exists purchase_charge_line (
  id             bigint primary key default nextval('erp_id_seq'),
  finance_txn_id bigint not null references finance_txn(id) on delete cascade,
  charge_code    text not null,              -- PURCHASE_CHARGE lookup
  description    text,
  sac_code       text,
  quantity       numeric(12,2) not null default 1,
  unit_amount    numeric(12,2) not null,     -- before GST
  gst_rate       numeric(5,2) not null default 0,
  gst_amount     numeric(12,2) not null default 0,
  seq            int not null default 1
);
create index if not exists purchase_charge_line_txn_idx on purchase_charge_line (finance_txn_id);

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select 'PURCHASE_CHARGE', 'Purchase Charge', 'Services and charges on a purchase bill that are not stock items (Finance › Inventory Purchase).', 'FINANCE', 'EXTENSIBLE', 'MIGRATION'
where not exists (select 1 from lookup_type where lookup_type = 'PURCHASE_CHARGE');
insert into lookup_value (lookup_type, lookup_code, meaning, tag, display_seq, system_flag, created_by)
select 'PURCHASE_CHARGE', v.c, v.m, v.sac, v.s, 'N', 'MIGRATION'
from (values ('DELIVERY', 'Delivery / freight', '996511', 10), ('PACKING', 'Packing & handling', '998540', 20), ('INSTALLATION', 'Installation / fitting', '995461', 30),
             ('REPAIR', 'Repair / service', '998729', 40), ('LABOUR', 'Labour charges', '998519', 50), ('OTHER', 'Other charge', null, 90)) v(c, m, sac, s)
where not exists (select 1 from lookup_value x where x.lookup_type = 'PURCHASE_CHARGE' and x.lookup_code = v.c);
