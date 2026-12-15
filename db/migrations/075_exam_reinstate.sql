-- Students who do not pass a grade exam that moves into a new academic year continue in the
-- same grade in that year (Reinstate action); kept here so a rollback can reverse it.
alter table exam_candidate add column if not exists reinstated_flag text not null default 'N' check (reinstated_flag in ('Y', 'N'));
alter table exam_candidate add column if not exists reinstated_on date;
alter table exam_candidate add column if not exists reinstated_from_ay_id bigint references academic_year(id);
alter table exam_candidate add column if not exists reinstated_to_ay_id bigint references academic_year(id);

insert into lookup_value (lookup_type, lookup_code, meaning, parent_code, tag, display_seq, system_flag, created_by)
select 'ACTION_REASON', 'GRADE_EXAM_NOT_PASSED', 'Grade Exam Not Passed (same grade, next year)', 'REINSTATE', 'STUDENT', 7, 'N', 'MIGRATION'
where exists (select 1 from lookup_type where lookup_type = 'ACTION_REASON')
  and not exists (select 1 from lookup_value where lookup_type = 'ACTION_REASON' and lookup_code = 'GRADE_EXAM_NOT_PASSED');

-- Marksheets: the level box shows the grade the student appeared for, not the grade promoted to.
update marksheet_template t set elements = (
  select jsonb_agg(case when e->>'key' = 'level_achieved' then jsonb_set(e, '{key}', '"level"') else e end order by ord)
  from jsonb_array_elements(t.elements) with ordinality x(e, ord))
where exists (select 1 from jsonb_array_elements(t.elements) e where e->>'key' = 'level_achieved');
