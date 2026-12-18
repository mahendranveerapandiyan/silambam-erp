-- old grade exam results loaded from Excel are kept as bulk jobs of their own type
alter table bulk_job drop constraint bulk_job_job_type_check;
alter table bulk_job add constraint bulk_job_job_type_check check (job_type in ('UPLOAD', 'MASS', 'UPDATE', 'EXAM'));
