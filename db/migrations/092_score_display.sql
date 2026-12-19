-- How skill scores are shown for a category: exact (2 decimals), rounded to the nearest whole number, or rounded up
alter table cmp_comp_category add column if not exists score_display text not null default 'EXACT';
alter table cmp_comp_category drop constraint if exists cmp_comp_category_score_display_check;
alter table cmp_comp_category add constraint cmp_comp_category_score_display_check check (score_display in ('EXACT', 'ROUND', 'UP'));
