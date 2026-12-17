-- Team logo (shown on the sparring sheet of team competitions).
alter table cmp_team add column if not exists logo_mime text;
alter table cmp_team add column if not exists logo_data bytea;
