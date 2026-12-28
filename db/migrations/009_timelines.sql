-- Matches whose timeline is still to be read. The timeline has what the match itself lacks, such as who died to whom.
create table lol.pending_timelines (
  match_id text primary key references lol.matches on delete cascade,
  attempts int not null default 0,
  last_error text,
  retry_at timestamptz default now() -- null once given up
);
insert into lol.pending_timelines (match_id) select id from lol.matches where not remake;

-- Riot counts each kind of ping by itself. New matches get the total when they are saved.
update lol.player_matches p set data = p.data || jsonb_build_object('totalPings', pings.total)
from (
  select match_id, player_id, sum(value::numeric)::int as total
  from lol.player_matches, jsonb_each_text(data) where key like '%Pings' and key <> 'totalPings' group by 1, 2
) pings
where pings.match_id = p.match_id and pings.player_id = p.player_id;

-- "best" is for a record within one game: totals show the highest game, because adding records up means nothing.
alter table lol.stats drop constraint stats_style_check, add check (style in ('count', 'minutes', 'rate', 'percent', 'best'));
alter table lol.stats drop constraint stats_section_check, add check (section in ('main', 'fighting', 'lane', 'other'));

insert into lol.stats (field, label, what, in_challenges, style, low, section) values
  ('soloDeaths', 'Solo deaths', 'Deaths to one enemy who had no help.', false, 'count', true, 'fighting'),
  ('longestWithoutDying', 'Longest without dying', 'The longest stretch of a game without a death, in minutes.', false, 'best', false, 'fighting'),
  ('largestKillingSpree', 'Largest killing spree', 'The most kills in a row without dying.', false, 'best', false, 'fighting'),
  ('enemyChampionImmobilizations', 'Enemies immobilized', 'Times they stunned, rooted or otherwise held an enemy champion in place.', true, 'count', false, 'fighting'),
  ('knockEnemyIntoTeamAndKill', 'Knocked into the team', 'Enemies knocked into their team and killed.', true, 'count', false, 'fighting'),
  ('maxKillDeficit', 'Biggest kill deficit', 'The furthest behind in kills during a game. Fewer is better.', true, 'best', true, 'fighting'),
  ('damageDealtToTurrets', 'Turret damage', 'Damage to turrets.', false, 'count', false, 'lane'),
  ('unspentGold', 'Unspent gold', 'Gold still in the pocket when the game ended. Less is better.', false, 'count', true, 'lane'),
  ('totalPings', 'Total pings', 'Pings of every kind.', false, 'count', false, 'other')
-- The admin may have added some of these already. Their names and settings stay.
on conflict (field) do update set shown = true, section = excluded.section;
