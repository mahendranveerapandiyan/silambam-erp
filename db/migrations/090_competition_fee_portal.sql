-- Competition fee: shown to students / parents in their login, or only to masters and the office
alter table cmp_competition add column if not exists fee_portal_flag text not null default 'Y';
