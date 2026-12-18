-- Students / Staff: Excel correction & update of existing records is kept as a bulk job of its own type
alter table bulk_job drop constraint bulk_job_job_type_check;
alter table bulk_job add constraint bulk_job_job_type_check check (job_type in ('UPLOAD', 'MASS', 'UPDATE'));
