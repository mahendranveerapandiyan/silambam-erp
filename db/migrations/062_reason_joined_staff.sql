-- Withdrawal reason used when a student is hired as staff (Students › Hire as Staff).
insert into lookup_value (lookup_type, lookup_code, meaning, parent_code, tag, display_seq, system_flag, created_by)
select 'ACTION_REASON', 'JOINED_STAFF', 'Joined as staff', 'TERMINATION', 'STUDENT', 60, 'Y', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'ACTION_REASON')
  and not exists (select 1 from lookup_value where lookup_type = 'ACTION_REASON' and lookup_code = 'JOINED_STAFF');
