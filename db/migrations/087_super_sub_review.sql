-- Super Sub card (a player changed in a bout after the competing method is chosen; limited per team per category)
-- and Review (a team asks the referee to look again at a decision in a stick fight bout; limited per match)
alter table cmp_competition add column if not exists match_rules jsonb not null default '{}'::jsonb;

create table if not exists cmp_super_sub (
  id bigint primary key default nextval('erp_id_seq'),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  bout_id bigint not null references cmp_bout(id) on delete cascade,
  team_id bigint not null references cmp_team(id),
  side text not null check (side in ('RED', 'BLUE')),
  out_person_id bigint references person(id), out_guest_id bigint references cmp_guest(id),
  in_person_id bigint references person(id), in_guest_id bigint references cmp_guest(id),
  reason text,
  created_by text, creation_date timestamptz not null default now(),
  check (in_person_id is not null or in_guest_id is not null)
);
create unique index if not exists cmp_super_sub_bout_side on cmp_super_sub (bout_id, side);

create table if not exists cmp_bout_review (
  id bigint primary key default nextval('erp_id_seq'),
  bout_id bigint not null references cmp_bout(id) on delete cascade,
  team_id bigint references cmp_team(id),
  side text not null check (side in ('RED', 'BLUE')),
  round_label text,
  reason text not null,
  outcome_code text not null default 'PENDING' check (outcome_code in ('PENDING', 'UPHELD', 'REJECTED')),
  decision_note text,
  requested_by text, requested_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz
);
create index if not exists cmp_bout_review_bout on cmp_bout_review (bout_id);
