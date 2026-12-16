-- Competition day: who takes part in each stage (in order), skill score sheets per entry, results.
create table if not exists cmp_stage_entrant (
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  stage_no int not null,
  entry_id bigint not null references cmp_entry(id) on delete cascade,
  order_no int not null,
  group_no int,
  primary key (comp_category_id, stage_no, entry_id)
);
alter table cmp_comp_category add column if not exists stage_done_flag text not null default 'N';
alter table cmp_entry add column if not exists skill_done_flag text not null default 'N';
alter table cmp_entry add column if not exists result_notified_at timestamptz;
alter table cmp_bout add column if not exists started_at timestamptz;
create index if not exists cmp_bout_cat_idx on cmp_bout(comp_category_id, stage_no, round_no);
