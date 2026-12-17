-- New evaluation process: Individual and Sparring Based (skills first, then fights with the skill score as the opening "Individual Score").
alter table cmp_eval_template drop constraint if exists cmp_eval_template_process_code_check;
alter table cmp_eval_template add constraint cmp_eval_template_process_code_check check (process_code in ('SKILL', 'SPARRING', 'OPTION', 'SKILL_SPARRING'));
