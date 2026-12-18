-- Guest participants: students of other schools who take part in competitions. Kept for future
-- tournaments; no student record, fee page or login. Grouped by their school.
create table if not exists cmp_school (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  name text not null, place text, contact_name text, phone text, email text, coach text,
  active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now()
);
create unique index if not exists cmp_school_name_uk on cmp_school (enterprise_id, lower(name));

create table if not exists cmp_guest (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  guest_number text not null,
  school_id bigint references cmp_school(id),
  full_name text not null, date_of_birth date, gender_code text, weight_kg numeric, height_cm numeric, standard text,
  contact_name text, phone text,
  id_type_code text, id_number text, id_number_norm text,
  photo_mime text, photo_data bytea, notes text,
  active_flag text not null default 'Y',
  created_by text, creation_date timestamptz not null default now(), last_updated_by text, last_update_date timestamptz not null default now(),
  unique (enterprise_id, guest_number)
);
create unique index if not exists cmp_guest_id_uk on cmp_guest (enterprise_id, id_type_code, id_number_norm) where id_number_norm is not null;
create index if not exists cmp_guest_school_idx on cmp_guest (school_id);

alter table cmp_entry add column if not exists guest_id bigint references cmp_guest(id);
alter table cmp_entry add column if not exists fee_amount numeric;
alter table cmp_entry drop constraint if exists cmp_entry_check;
alter table cmp_entry add constraint cmp_entry_check check (person_id is not null or team_id is not null or guest_id is not null);
create unique index if not exists cmp_entry_guest_uk on cmp_entry (comp_category_id, guest_id) where guest_id is not null;

-- guest entry fees are paid by their school, once per competition
create table if not exists cmp_school_payment (
  id bigint primary key default nextval('erp_id_seq'),
  competition_id bigint not null references cmp_competition(id) on delete cascade,
  school_id bigint not null references cmp_school(id),
  amount numeric not null, payment_date date not null, mode text, reference text,
  created_by text, creation_date timestamptz not null default now()
);
