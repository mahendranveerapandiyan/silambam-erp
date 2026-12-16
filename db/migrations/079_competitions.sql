-- Competitions module: sports, arenas, teams, levels, categories, tournament types (stages),
-- evaluation templates, competitions with categories / arenas / fees, entries, fixtures and scores.

-- ---------------------------------------------------------------- masters
create table if not exists cmp_sport (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  code text not null, name text not null, description text,
  seeded_flag text not null default 'N', active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, code)
);
create table if not exists cmp_arena (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  sport_id bigint not null references cmp_sport(id),
  name text not null, location text, description text, active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now()
);
create table if not exists cmp_team (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  sport_id bigint not null references cmp_sport(id),
  name text not null, code text, colour text, coach text, active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now()
);
create table if not exists cmp_level (
  id bigint primary key default nextval('erp_id_seq'),
  sport_id bigint not null references cmp_sport(id) on delete cascade,
  level_no int not null, name text not null, active_flag text not null default 'Y',
  unique (sport_id, level_no)
);
create table if not exists cmp_category (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  sport_id bigint not null references cmp_sport(id),
  level_id bigint references cmp_level(id),
  competition_type text not null check (competition_type in ('INDIVIDUAL', 'TEAM')),
  name text not null, code text, description text,
  min_teams int, max_teams int, min_members int, max_members int,
  active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now()
);
create table if not exists cmp_category_rule (
  id bigint primary key default nextval('erp_id_seq'),
  category_id bigint not null references cmp_category(id) on delete cascade,
  field_code text not null, operator text not null, value text not null
);
-- Knockout / points table / combined; a combined type has stages (level 1 points, level 2 knockout …)
create table if not exists cmp_tournament_type (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  code text not null, name text not null, format text not null check (format in ('KNOCKOUT', 'POINTS', 'COMBINED')),
  points_win numeric not null default 3, points_draw numeric not null default 1, points_loss numeric not null default 0,
  description text, seeded_flag text not null default 'N', active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, code)
);
create table if not exists cmp_tournament_stage (
  id bigint primary key default nextval('erp_id_seq'),
  type_id bigint not null references cmp_tournament_type(id) on delete cascade,
  stage_no int not null, name text not null, format text not null check (format in ('KNOCKOUT', 'POINTS')),
  groups_count int, advance_count int,
  unique (type_id, stage_no)
);
-- Evaluation templates (per sport): skills, sparring and how they combine – all in config
create table if not exists cmp_eval_template (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  sport_id bigint not null references cmp_sport(id),
  process_code text not null check (process_code in ('SKILL', 'SPARRING', 'OPTION')),
  name text not null, description text, config jsonb not null default '{}'::jsonb, active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now()
);

-- ---------------------------------------------------------------- competitions
create table if not exists cmp_competition (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  code text not null, name text not null, description text,
  sport_id bigint not null references cmp_sport(id),
  competition_type text not null check (competition_type in ('INDIVIDUAL', 'TEAM')),
  level_id bigint references cmp_level(id),
  start_date date not null, end_date date not null, venue text,
  tournament_type_id bigint references cmp_tournament_type(id),
  bye_system text not null default 'LFM' check (bye_system in ('MANUAL', 'LFM', 'TOP_SEED')),
  draw_method text not null default 'SLOT' check (draw_method in ('SLOT', 'RANDOM', 'REGISTRATION', 'MANUAL')),
  eval_template_id bigint references cmp_eval_template(id),
  fee_amount numeric, fee_due_date date,
  registration_open date, registration_close date, action_cutoff date,
  notify_staff text not null default 'Y', notify_students text not null default 'N',
  status_code text not null default 'DRAFT' check (status_code in ('DRAFT', 'PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  setup_step int not null default 1,
  published_at timestamptz, published_by text,
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, code)
);
create table if not exists cmp_competition_team (
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  team_id bigint not null references cmp_team(id),
  primary key (competition_id, team_id)
);
create table if not exists cmp_competition_arena (
  id bigint primary key default nextval('erp_id_seq'),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  arena_id bigint not null references cmp_arena(id),
  unique (competition_id, arena_id)
);
create table if not exists cmp_arena_staff (
  id bigint primary key default nextval('erp_id_seq'),
  competition_arena_id bigint not null references cmp_competition_arena(id) on delete cascade,
  person_id bigint not null references person(id),
  role_code text not null default 'STAFF' check (role_code in ('INCHARGE', 'STAFF')),
  unique (competition_arena_id, person_id)
);
-- categories of a competition; template / tournament type / bye / draw / fee can differ per category
create table if not exists cmp_comp_category (
  id bigint primary key default nextval('erp_id_seq'),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  category_id bigint not null references cmp_category(id),
  competition_arena_id bigint references cmp_competition_arena(id) on delete set null,
  eval_template_id bigint references cmp_eval_template(id),
  tournament_type_id bigint references cmp_tournament_type(id),
  bye_system text, draw_method text, fee_amount numeric,
  status_code text not null default 'OPEN' check (status_code in ('OPEN', 'RUNNING', 'COMPLETED')),
  current_stage int not null default 1,
  unique (competition_id, category_id)
);
-- an entrant: a student (individual) or a team (team competitions, with members)
create table if not exists cmp_entry (
  id bigint primary key default nextval('erp_id_seq'),
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  person_id bigint references person(id),
  team_id bigint references cmp_team(id),
  method_code text check (method_code in ('SKILL', 'SPARRING')),
  skills text[] not null default '{}',
  slot_no int, seed_no int,
  fee_demand_id bigint,
  status_code text not null default 'REGISTERED' check (status_code in ('REGISTERED', 'WITHDRAWN', 'ELIMINATED', 'DISQUALIFIED')),
  skill_score numeric, final_position int,
  registered_by text, registered_at timestamptz not null default now(),
  check (person_id is not null or team_id is not null)
);
create unique index if not exists cmp_entry_person_uk on cmp_entry (comp_category_id, person_id) where person_id is not null;
create unique index if not exists cmp_entry_team_uk on cmp_entry (comp_category_id, team_id) where team_id is not null;
create table if not exists cmp_entry_member (
  entry_id bigint not null references cmp_entry(id) on delete cascade,
  person_id bigint not null references person(id),
  substitute_flag text not null default 'N',
  primary key (entry_id, person_id)
);
-- skill scores: one row per entry, skill and section (and a negative mark line per skill)
create table if not exists cmp_skill_score (
  id bigint primary key default nextval('erp_id_seq'),
  entry_id bigint not null references cmp_entry(id) on delete cascade,
  stage_no int not null default 1,
  skill_key text not null, section_key text not null,
  score numeric, negative numeric, negative_reason text, time_taken_sec int,
  entered_by text, entered_at timestamptz not null default now(),
  unique (entry_id, stage_no, skill_key, section_key)
);
-- bouts (knockout) and matches (points table)
create table if not exists cmp_bout (
  id bigint primary key default nextval('erp_id_seq'),
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  stage_no int not null default 1, round_no int not null, group_no int, bout_no int not null,
  red_entry_id bigint references cmp_entry(id), blue_entry_id bigint references cmp_entry(id),
  bye_flag text not null default 'N',
  status_code text not null default 'SCHEDULED' check (status_code in ('SCHEDULED', 'LIVE', 'DONE')),
  red_total numeric, blue_total numeric,
  winner_entry_id bigint references cmp_entry(id), draw_flag text not null default 'N',
  decided_by text, tie_break_code text, disqualified_entry_id bigint references cmp_entry(id), disqualify_reason text,
  arena_id bigint references cmp_arena(id),
  scored_by text, scored_at timestamptz
);
create table if not exists cmp_bout_score (
  id bigint primary key default nextval('erp_id_seq'),
  bout_id bigint not null references cmp_bout(id) on delete cascade,
  side text not null check (side in ('RED', 'BLUE')),
  round_key text not null, sub_flag text not null default 'N',
  points numeric, negative numeric, negative_reason text, warnings int,
  unique (bout_id, side, round_key, sub_flag)
);

alter table cmp_entry add column if not exists sub_person_id bigint references person(id);

-- ---------------------------------------------------------------- lookups
insert into lookup_type (lookup_type, meaning, module_code, access_level, parent_lookup_type)
select v.t, v.m, 'COMMON', 'USER', null from (values
  ('CMP_DISQUALIFY_REASON', 'Competition – reasons for disqualification'),
  ('CMP_NEGATIVE_REASON', 'Competition – reasons for negative marks'),
  ('CMP_TIE_BREAK', 'Competition – how a tied bout is decided')) as v(t, m)
where not exists (select 1 from lookup_type x where x.lookup_type = v.t);
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.* from (values
  ('CMP_DISQUALIFY_REASON', 'FOUL_PLAY', 'Foul play', 1, 'N', 'MIGRATION'),
  ('CMP_DISQUALIFY_REASON', 'WARNINGS', 'Too many warnings', 2, 'N', 'MIGRATION'),
  ('CMP_DISQUALIFY_REASON', 'ABSENT', 'Did not report', 3, 'N', 'MIGRATION'),
  ('CMP_DISQUALIFY_REASON', 'INJURY', 'Injury / cannot continue', 4, 'N', 'MIGRATION'),
  ('CMP_DISQUALIFY_REASON', 'MISCONDUCT', 'Misconduct', 5, 'N', 'MIGRATION'),
  ('CMP_NEGATIVE_REASON', 'OUT_OF_ARENA', 'Stepped out of the arena', 1, 'N', 'MIGRATION'),
  ('CMP_NEGATIVE_REASON', 'STICK_DROP', 'Dropped the stick', 2, 'N', 'MIGRATION'),
  ('CMP_NEGATIVE_REASON', 'ILLEGAL_HIT', 'Illegal hit', 3, 'N', 'MIGRATION'),
  ('CMP_NEGATIVE_REASON', 'TIME_EXCEEDED', 'Time exceeded', 4, 'N', 'MIGRATION'),
  ('CMP_NEGATIVE_REASON', 'WARNING', 'Warning', 5, 'N', 'MIGRATION'),
  ('CMP_TIE_BREAK', 'TOSS', 'Toss (heads / tails)', 1, 'N', 'MIGRATION'),
  ('CMP_TIE_BREAK', 'REFEREE', 'Referee decision', 2, 'N', 'MIGRATION'),
  ('CMP_TIE_BREAK', 'FEWER_NEGATIVE', 'Fewer negative marks', 3, 'N', 'MIGRATION'),
  ('FEE_TYPE', 'COMPETITION', 'Competition Fee', 20, 'N', 'MIGRATION')
) as v(lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
where exists (select 1 from lookup_type t where t.lookup_type = v.lookup_type)
on conflict (lookup_type, lookup_code) do nothing;

-- ---------------------------------------------------------------- seeds: Silambam, levels, tournament types
insert into cmp_sport (enterprise_id, code, name, description, seeded_flag, created_by)
select e.id, 'SILAMBAM', 'Silambam', 'Tamil stick martial art', 'Y', 'MIGRATION' from enterprise e
where not exists (select 1 from cmp_sport s where s.enterprise_id = e.id and s.code = 'SILAMBAM');
insert into cmp_level (sport_id, level_no, name)
select s.id, v.n, v.name from cmp_sport s, (values (1, 'Intra-School'), (2, 'Inter-School'), (3, 'Zone Level'), (4, 'State Level'), (5, 'National Level'), (6, 'International Level')) v(n, name)
where s.code = 'SILAMBAM' on conflict (sport_id, level_no) do nothing;
insert into cmp_tournament_type (enterprise_id, code, name, format, description, seeded_flag, created_by)
select e.id, v.code, v.name, v.format, v.d, 'Y', 'MIGRATION' from enterprise e, (values
  ('KNOCKOUT', 'Knockout', 'KNOCKOUT', 'Losers are eliminated each round until one champion is left.'),
  ('POINTS', 'Points Table', 'POINTS', 'Everyone meets everyone in their group (round robin); the points table decides the positions.'),
  ('COMBINED', 'Group Stage + Knockout', 'COMBINED', 'Level 1 group matches on points, then Top 16, Quarter Finals, Semi Finals and Final as knockout.')) v(code, name, format, d)
where not exists (select 1 from cmp_tournament_type t where t.enterprise_id = e.id and t.code = v.code);
insert into cmp_tournament_stage (type_id, stage_no, name, format, groups_count, advance_count)
select t.id, v.n, v.name, v.f, v.g, v.a from cmp_tournament_type t, (values
  (1, 'Level 1 – Group Stage', 'POINTS', 4, 16), (2, 'Level 2 – Top 16', 'KNOCKOUT', null, 8), (3, 'Level 3 – Quarter Finals', 'KNOCKOUT', null, 4),
  (4, 'Level 4 – Semi Finals', 'KNOCKOUT', null, 2), (5, 'Level 5 – Final', 'KNOCKOUT', null, 1)) v(n, name, f, g, a)
where t.code = 'COMBINED' on conflict (type_id, stage_no) do nothing;
insert into cmp_tournament_stage (type_id, stage_no, name, format, groups_count, advance_count)
select t.id, 1, case t.format when 'KNOCKOUT' then 'Knockout' else 'Points Table' end, t.format, case t.format when 'POINTS' then 1 end, case t.format when 'KNOCKOUT' then 1 end
from cmp_tournament_type t where t.code in ('KNOCKOUT', 'POINTS') on conflict (type_id, stage_no) do nothing;
