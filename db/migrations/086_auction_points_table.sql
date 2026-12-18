-- Player auction (team owners bid for the registered players) and the team points table of a competition

-- the team an individual entrant plays for (set by the auction); team entries keep team_id
alter table cmp_entry add column if not exists play_team_id bigint references cmp_team(id);
-- points table settings of a competition (win points, fair play, net average, tie-breaks …)
alter table cmp_competition add column if not exists points_config jsonb not null default '{}'::jsonb;

create table if not exists cmp_auction (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  name text not null,
  auction_date date,
  status_code text not null default 'DRAFT' check (status_code in ('DRAFT', 'LIVE', 'PAUSED', 'CLOSED')),
  config jsonb not null default '{}'::jsonb,
  previous_auction_id bigint references cmp_auction(id) on delete set null,
  current_player_id bigint,
  round_no int not null default 1,
  change_seq bigint not null default 0,
  created_by text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now()
);

create table if not exists cmp_auction_team (
  auction_id bigint not null references cmp_auction(id) on delete cascade,
  team_id bigint not null references cmp_team(id),
  owner_name text, owner_user_id bigint references user_account(id),
  co_owner_name text, co_owner_user_id bigint references user_account(id),
  credit_override numeric,
  acknowledged_at timestamptz, acknowledged_by text,
  primary key (auction_id, team_id)
);

create table if not exists cmp_auction_category (
  auction_id bigint not null references cmp_auction(id) on delete cascade,
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  base_state numeric not null default 300,
  base_normal numeric not null default 200,
  mandatory_flag text not null default 'Y',
  primary key (auction_id, comp_category_id)
);

create table if not exists cmp_auction_player (
  id bigint primary key default nextval('erp_id_seq'),
  auction_id bigint not null references cmp_auction(id) on delete cascade,
  person_id bigint references person(id),
  guest_id bigint references cmp_guest(id),
  comp_category_id bigint not null references cmp_comp_category(id) on delete cascade,
  state_flag text not null default 'N',
  base_credit numeric not null default 0,
  status_code text not null default 'POOL' check (status_code in ('POOL', 'SOLD', 'UNSOLD', 'RETAINED', 'WITHDRAWN')),
  team_id bigint references cmp_team(id),
  price numeric,
  round_no int not null default 1,
  order_no int,
  sold_at timestamptz,
  note text,
  check (person_id is not null or guest_id is not null)
);
create unique index if not exists cmp_auction_player_person on cmp_auction_player (auction_id, person_id) where person_id is not null;
create unique index if not exists cmp_auction_player_guest on cmp_auction_player (auction_id, guest_id) where guest_id is not null;

create table if not exists cmp_auction_bid (
  id bigint primary key default nextval('erp_id_seq'),
  auction_id bigint not null references cmp_auction(id) on delete cascade,
  player_id bigint not null references cmp_auction_player(id) on delete cascade,
  team_id bigint not null references cmp_team(id),
  amount numeric not null,
  round_no int not null default 1,
  valid_flag text not null default 'Y',
  note text,
  bid_by text,
  bid_at timestamptz not null default now()
);
create index if not exists cmp_auction_bid_player on cmp_auction_bid (player_id, round_no);

-- fair play marks of a team in a competition (auction penalties, conduct, any manual mark)
create table if not exists cmp_fairplay (
  id bigint primary key default nextval('erp_id_seq'),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  team_id bigint not null references cmp_team(id),
  points numeric not null,
  reason text not null,
  source_code text not null default 'MANUAL' check (source_code in ('MANUAL', 'CONDUCT', 'AUCTION_OVERBID', 'AUCTION_MANDATORY', 'AUCTION_CONDUCT')),
  auction_id bigint references cmp_auction(id) on delete cascade,
  player_id bigint references cmp_auction_player(id) on delete set null,
  created_by text, creation_date timestamptz not null default now()
);
create index if not exists cmp_fairplay_comp on cmp_fairplay (competition_id, team_id);
