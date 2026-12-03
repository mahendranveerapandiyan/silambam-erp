-- One list of parties: a customer can also be a supplier (Finance › Customers › "Also a supplier").
-- Existing suppliers become customers (matched by GSTIN, else by name) and purchases, supplier
-- payments and purchase returns point at them. The old supplier table is kept as supplier_retired.
alter table customer add column if not exists is_supplier text not null default 'N';
alter table customer add column if not exists is_customer text not null default 'Y';
alter table customer add column if not exists credit_days int;
alter table customer add column if not exists payment_terms text;
alter table customer add column if not exists bank_details text;

do $$
declare s record; cid bigint; n int; st text;
begin
  if to_regclass('public.supplier') is null then return; end if;
  create temp table sup_map (supplier_id bigint primary key, customer_id bigint) on commit drop;
  for s in select * from supplier order by id loop
    select c.id into cid from customer c where c.enterprise_id = s.enterprise_id
      and ((s.gstin is not null and c.gstin = s.gstin) or lower(c.name) = lower(s.name)) order by (c.gstin = s.gstin) desc nulls last limit 1;
    if cid is null then
      select coalesce(max(nullif(regexp_replace(code, '\D', '', 'g'), '')::int), 0) + 1 into n from customer where enterprise_id = s.enterprise_id and code like 'CUS-%';
      st := coalesce(substr(s.gstin, 1, 2), (select gst_state_code from enterprise where id = s.enterprise_id), '33');
      insert into customer (enterprise_id, code, customer_type, name, contact_person, phone, email, gst_registered, gstin, pan, state_code, address, city,
          notes, active_flag, is_customer, is_supplier, credit_days, payment_terms, bank_details, created_by, last_updated_by)
        values (s.enterprise_id, 'CUS-' || lpad(n::text, 4, '0'), case when s.gstin is not null and substr(s.gstin, 6, 1) = 'P' then 'INDIVIDUAL' else 'COMPANY' end,
          s.name, s.contact_person, s.phone, s.email, case when s.gstin is not null then 'Y' else 'N' end, s.gstin, case when s.gstin is not null then substr(s.gstin, 3, 10) end,
          st, s.address, s.city, s.notes, s.active_flag, 'N', 'Y', s.credit_days, s.payment_terms, s.bank_details, 'MIGRATION', 'MIGRATION')
        returning id into cid;
    else
      update customer set is_supplier = 'Y', credit_days = coalesce(credit_days, s.credit_days), payment_terms = coalesce(payment_terms, s.payment_terms),
        bank_details = coalesce(bank_details, s.bank_details) where id = cid;
    end if;
    insert into sup_map values (s.id, cid);
    cid := null;
  end loop;
  -- repoint the references
  alter table finance_txn drop constraint if exists finance_txn_supplier_id_fkey;
  alter table purchase_return drop constraint if exists purchase_return_supplier_id_fkey;
  alter table supplier_payment drop constraint if exists supplier_payment_supplier_id_fkey;
  update finance_txn f set supplier_id = m.customer_id from sup_map m where f.supplier_id = m.supplier_id;
  update purchase_return r set supplier_id = m.customer_id from sup_map m where r.supplier_id = m.supplier_id;
  update supplier_payment p set supplier_id = m.customer_id from sup_map m where p.supplier_id = m.supplier_id;
  alter table supplier rename to supplier_retired;
end $$;

alter table finance_txn drop constraint if exists finance_txn_supplier_id_fkey;
alter table purchase_return drop constraint if exists purchase_return_supplier_id_fkey;
alter table supplier_payment drop constraint if exists supplier_payment_supplier_id_fkey;
alter table finance_txn add constraint finance_txn_supplier_id_fkey foreign key (supplier_id) references customer(id);
alter table purchase_return add constraint purchase_return_supplier_id_fkey foreign key (supplier_id) references customer(id);
alter table supplier_payment add constraint supplier_payment_supplier_id_fkey foreign key (supplier_id) references customer(id);
delete from structure_code_rule where entity_key = 'suppliers';
update role_privilege set can_view = 'N', can_read = 'N', can_write = 'N' where privilege_code = 'CD_SUPPLIER_PRV';
