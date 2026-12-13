-- Excel create / update / delete of setup records (jobs, grades, departments …) use the bulk_job table too.
alter table bulk_job drop constraint if exists bulk_job_person_kind_check;
alter table bulk_job add constraint bulk_job_person_kind_check check (person_kind in ('STUDENT', 'STAFF', 'SETUP'));
alter table bulk_job add column if not exists entity_key text;
