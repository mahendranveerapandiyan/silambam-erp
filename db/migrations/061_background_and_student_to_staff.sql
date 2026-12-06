-- Student school details; staff work experience and education; their documents;
-- students hired as staff (with rollback).
create table if not exists person_school (
  id bigint primary key default nextval('erp_id_seq'),
  person_id bigint not null references person(id) on delete cascade,
  school_name text not null, address text, medium_code text, board_code text, standard text,
  total_marks numeric(8,2), obtained_marks numeric(8,2), tc_number text, seq int not null default 1,
  created_by text, creation_date timestamptz not null default now()
);
create table if not exists person_experience (
  id bigint primary key default nextval('erp_id_seq'),
  person_id bigint not null references person(id) on delete cascade,
  company_name text not null, address text, designation text, from_date date not null, to_date date not null,
  seq int not null default 1, created_by text, creation_date timestamptz not null default now(),
  check (to_date >= from_date)
);
create table if not exists person_education (
  id bigint primary key default nextval('erp_id_seq'),
  person_id bigint not null references person(id) on delete cascade,
  level_code text not null, course text, institution text not null, board_university text,
  year_of_passing int, score text, seq int not null default 1,
  created_by text, creation_date timestamptz not null default now()
);
-- documents of those rows: TC, experience / offer letters, certificates
create table if not exists person_document (
  id bigint primary key default nextval('erp_id_seq'),
  person_id bigint not null references person(id) on delete cascade,
  ref_table text not null, ref_id bigint, doc_kind text not null,
  file_name text, mime text not null, data bytea not null,
  created_by text, creation_date timestamptz not null default now()
);
create index if not exists person_document_ref_idx on person_document (ref_table, ref_id);

create table if not exists student_staff_move (
  id bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  person_id bigint not null references person(id) on delete cascade,
  student_assignment_id bigint not null,
  staff_assignment_id bigint,
  move_date date not null,
  staff_user_ids bigint[] not null default '{}',
  status_code text not null default 'ACTIVE',   -- ACTIVE / ROLLED_BACK
  created_by text, creation_date timestamptz not null default now(),
  rolled_back_by text, rolled_back_at timestamptz
);

insert into lookup_type (lookup_type, meaning, description, module_code, access_level, created_by)
select v.t, v.m, v.d, 'WORKFORCE', 'EXTENSIBLE', 'MIGRATION'
from (values ('SCHOOL_MEDIUM', 'Medium of Instruction', 'Language a student studied in at school.'),
             ('EDUCATION_BOARD', 'Education Board', 'School board (CBSE, Matriculation, ICSE …).'),
             ('EDUCATION_LEVEL', 'Education Level', 'Levels of staff education, from school to college.')) v(t, m, d)
where not exists (select 1 from lookup_type x where x.lookup_type = v.t);
insert into lookup_value (lookup_type, lookup_code, meaning, display_seq, system_flag, created_by)
select v.t, v.c, v.m, v.s, 'N', 'MIGRATION'
from (values
  ('SCHOOL_MEDIUM', 'ENGLISH', 'English', 10), ('SCHOOL_MEDIUM', 'TAMIL', 'Tamil', 20), ('SCHOOL_MEDIUM', 'HINDI', 'Hindi', 30), ('SCHOOL_MEDIUM', 'OTHER', 'Other', 90),
  ('EDUCATION_BOARD', 'CBSE', 'CBSE', 10), ('EDUCATION_BOARD', 'MATRIC', 'Matriculation', 20), ('EDUCATION_BOARD', 'STATE', 'State Board', 30),
  ('EDUCATION_BOARD', 'ICSE', 'ICSE', 40), ('EDUCATION_BOARD', 'IGCSE', 'IGCSE / Cambridge', 50), ('EDUCATION_BOARD', 'OTHER', 'Other', 90),
  ('EDUCATION_LEVEL', 'SSLC', '10th / SSLC', 10), ('EDUCATION_LEVEL', 'HSC', '12th / HSC', 20), ('EDUCATION_LEVEL', 'ITI', 'ITI', 30), ('EDUCATION_LEVEL', 'DIPLOMA', 'Diploma', 40),
  ('EDUCATION_LEVEL', 'UG', 'Undergraduate degree', 50), ('EDUCATION_LEVEL', 'PG', 'Postgraduate degree', 60), ('EDUCATION_LEVEL', 'MPHIL', 'M.Phil', 70),
  ('EDUCATION_LEVEL', 'PHD', 'Ph.D', 80), ('EDUCATION_LEVEL', 'CERT', 'Certification / course', 85), ('EDUCATION_LEVEL', 'OTHER', 'Other', 90)) v(t, c, m, s)
where not exists (select 1 from lookup_value x where x.lookup_type = v.t and x.lookup_code = v.c);
