-- Academic year dates must be real (no 5-digit years such as 20207) and end after they start.
-- NOT VALID: an existing year with a typing slip is not blocked here; the Academic Years page points it out to be corrected.
do $$ begin
  alter table academic_year add constraint academic_year_dates_chk
    check (end_date > start_date and start_date >= date '1990-01-01' and end_date <= date '2100-12-31') not valid;
exception when duplicate_object then null; end $$;
