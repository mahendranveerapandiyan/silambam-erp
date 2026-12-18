-- Auction: a player is bought by the team (not for one category) and can play every category they are
-- eligible for; base credit by the player's level – normal, state, national, international.
alter table cmp_auction_category add column if not exists base_national numeric;
alter table cmp_auction_category add column if not exists base_international numeric;
update cmp_auction_category set base_national = coalesce(base_national, base_state + 100), base_international = coalesce(base_international, base_state + 200);

alter table cmp_auction_player add column if not exists level_code text not null default 'NONE';
alter table cmp_auction_player drop constraint if exists cmp_auction_player_level_check;
alter table cmp_auction_player add constraint cmp_auction_player_level_check check (level_code in ('NONE', 'STATE', 'NATIONAL', 'INTERNATIONAL'));
update cmp_auction_player set level_code = 'STATE' where state_flag = 'Y' and level_code = 'NONE';
-- every auction category the player is eligible for (the team may enter them in any of these)
alter table cmp_auction_player add column if not exists eligible_categories bigint[] not null default '{}';
update cmp_auction_player set eligible_categories = array[comp_category_id] where eligible_categories = '{}';
