-- Configuration › Field Settings: a field can also be hidden on its page.
alter table field_rule add column if not exists visible_flag text not null default 'Y';
do $$ begin
  alter table field_rule add constraint field_rule_visible_chk check (visible_flag in ('Y', 'N'));
exception when duplicate_object then null; end $$;
