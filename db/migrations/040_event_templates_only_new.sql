-- Event Evaluation Templates hold only templates made for events: exam templates moved there by 039 go back.
do $$
declare cutoff timestamptz; c record; orig bigint;
begin
  select applied_at into cutoff from schema_migrations where name = '039_event_templates.sql';
  if cutoff is null then return; end if;

  -- copies made by 039 ("… (event)"): competitions go back to the original exam template, the copy is removed
  for c in select * from evaluation_template where template_kind = 'EVENT' and created_by = 'MIGRATION' and creation_date <= cutoff + interval '1 minute' loop
    if exists (select 1 from event_entry_score x join evaluation_section s on s.id = x.section_id where s.template_id = c.id) then continue; end if;
    select id into orig from evaluation_template where enterprise_id = c.enterprise_id and code = regexp_replace(c.code, '_EVENT$', '') and template_kind = 'EXAM' limit 1;
    update event_competition set evaluation_template_id = orig where evaluation_template_id = c.id;
    update game_flow set evaluation_template_id = null where evaluation_template_id = c.id;
    delete from evaluation_template where id = c.id;
  end loop;

  -- exam templates converted in place by 039 (they existed before it): back to exam templates
  update game_flow set evaluation_template_id = null
  where evaluation_template_id in (select id from evaluation_template where template_kind = 'EVENT' and creation_date < cutoff);
  update evaluation_template set template_kind = 'EXAM', game_type_id = null, game_flow_id = null
  where template_kind = 'EVENT' and creation_date < cutoff;
end $$;
