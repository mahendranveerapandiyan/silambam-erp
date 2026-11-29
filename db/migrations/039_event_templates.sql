-- Event evaluation templates are kept apart from exam templates and belong to a game type (and optionally one flow).
alter table evaluation_template add column if not exists template_kind text not null default 'EXAM';   -- EXAM / EVENT
alter table evaluation_template add column if not exists game_type_id bigint references game_type(id) on delete set null;
alter table evaluation_template add column if not exists game_flow_id bigint references game_flow(id) on delete set null;

-- templates already used by game flows or tournament competitions become event templates
-- (a copy when exams use them too, so exams keep theirs)
do $$
declare t record; nid bigint; s record; ns bigint; gt bigint; usedByExam boolean;
begin
  for t in select * from evaluation_template et where et.template_kind = 'EXAM' and (
      exists (select 1 from game_flow f where f.evaluation_template_id = et.id) or exists (select 1 from event_competition c where c.evaluation_template_id = et.id)) loop
    select g.id into gt from game_flow f join game_type g on g.id = f.game_type_id
      where f.id = coalesce((select game_flow_id from event_competition where evaluation_template_id = t.id limit 1), (select id from game_flow where evaluation_template_id = t.id limit 1));
    usedByExam := exists (select 1 from exam_subject where evaluation_template_id = t.id) or exists (select 1 from exam_subject_component where evaluation_template_id = t.id);
    if not usedByExam then
      update evaluation_template set template_kind = 'EVENT', game_type_id = gt where id = t.id;
      continue;
    end if;
    insert into evaluation_template (enterprise_id, code, name, description, active_flag, template_kind, game_type_id, created_by)
      values (t.enterprise_id, left(t.code || '_EVENT', 60), t.name || ' (event)', t.description, t.active_flag, 'EVENT', gt, 'MIGRATION') returning id into nid;
    for s in select * from evaluation_section where template_id = t.id loop
      insert into evaluation_section (template_id, subject_id, name, group_name, input_type, weight_pct, min_rating, max_rating, display_seq)
        values (nid, s.subject_id, s.name, s.group_name, s.input_type, s.weight_pct, s.min_rating, s.max_rating, s.display_seq) returning id into ns;
      insert into evaluation_section_value (section_id, label, value, display_seq) select ns, label, value, display_seq from evaluation_section_value where section_id = s.id;
      update event_entry_score set section_id = ns where section_id = s.id and entry_id in (select e.id from event_entry e join event_competition c on c.id = e.competition_id where c.evaluation_template_id = t.id);
    end loop;
    update game_flow set evaluation_template_id = nid where evaluation_template_id = t.id;
    update event_competition set evaluation_template_id = nid where evaluation_template_id = t.id;
  end loop;
end $$;
