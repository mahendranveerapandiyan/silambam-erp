-- Option based: each player chooses their competing method (skill) in the arena, at the bout; it is scored on the bout sheet.
alter table cmp_bout add column if not exists red_methods text[];
alter table cmp_bout add column if not exists blue_methods text[];
alter table cmp_bout add column if not exists red_skill numeric;
alter table cmp_bout add column if not exists blue_skill numeric;
create table if not exists cmp_bout_skill (
  id bigint primary key default nextval('erp_id_seq'),
  bout_id bigint not null references cmp_bout(id) on delete cascade,
  side text not null check (side in ('RED', 'BLUE')),
  skill_key text not null, section_key text not null,
  score numeric, negative numeric, negative_reason text,
  unique (bout_id, side, skill_key, section_key)
);
