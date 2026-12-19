-- Knockout: the two losing semi-finalists play for 3rd place (instead of a joint 3rd)
alter table cmp_tournament_type add column if not exists third_place_flag text not null default 'Y';
alter table cmp_bout add column if not exists third_place_flag text not null default 'N';
