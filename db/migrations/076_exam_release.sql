-- When results and marksheets of an exam become visible to students / parents (portal), per part of the school.
-- The most specific rule for a student wins: section, class, grade, branch, business unit, legal employer, whole school.
-- No rule: results show on publishing, marksheets are not shown. A rule without a date keeps them hidden.
create table if not exists exam_release (
  id           bigint primary key default nextval('erp_id_seq'),
  exam_id      bigint not null references exam(id) on delete cascade,
  release_type text not null check (release_type in ('RESULT', 'MARKSHEET')),
  scope_level  text not null check (scope_level in ('ENTERPRISE', 'LE', 'BU', 'BRANCH', 'GRADE', 'CLASS', 'SECTION')),
  scope_id     bigint,
  visible_from timestamptz,
  created_by   text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now()
);
create unique index if not exists exam_release_uk on exam_release (exam_id, release_type, scope_level, coalesce(scope_id, 0));

-- notifications go out when a result / marksheet becomes visible (once)
alter table exam_candidate add column if not exists result_notified_at timestamptz;
alter table exam_candidate add column if not exists marksheet_notified_at timestamptz;
update exam_candidate set result_notified_at = now() where published_flag = 'Y' and result_notified_at is null;
