-- Siblings of a student: another student of the school (sibling_person_id) or someone studying elsewhere (name, dob, school, standard).
create table if not exists person_sibling (
  id                bigint primary key default nextval('erp_id_seq'),
  person_id         bigint not null references person(id) on delete cascade,
  sibling_person_id bigint references person(id) on delete cascade,
  name              text,
  date_of_birth     date,
  gender_code       text,
  school_name       text,
  standard          text,
  seq               int not null default 1,
  created_by        text, creation_date timestamptz not null default now(),
  check (sibling_person_id is not null or name is not null),
  check (sibling_person_id is null or sibling_person_id <> person_id)
);
create index if not exists person_sibling_person on person_sibling (person_id);
create unique index if not exists person_sibling_link on person_sibling (person_id, sibling_person_id) where sibling_person_id is not null;
