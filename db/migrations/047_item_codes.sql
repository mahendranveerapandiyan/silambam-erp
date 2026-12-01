-- Inventory item codes are generated (Enterprise › Code Generation › Inventory Item): ITM-0001, ITM-0002 …
-- Existing items keep their codes; codes already in use are skipped.
insert into structure_code_rule (enterprise_id, entity_key, method_code, prefix, separator, digits, start_no, last_updated_by)
select e.id, 'items', 'AUTO', 'ITM', '-', 4, 1, 'MIGRATION' from enterprise e
where not exists (select 1 from structure_code_rule r where r.enterprise_id = e.id and r.entity_key = 'items');
