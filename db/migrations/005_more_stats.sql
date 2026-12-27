-- What a stat is about. The leaderboard starts with the main ones, and everyone can show or hide the others.
alter table lol.stats add column section text not null default 'main' check (section in ('main', 'fighting', 'lane'));

insert into lol.stats (field, label, what, in_challenges, style, low, section) values
  ('totalTimeSpentDead', 'Minutes dead', 'Time on the grey screen. Fewer is better.', false, 'minutes', true, 'fighting'),
  ('skillshotsHit', 'Skillshots hit', 'Skillshots that hit an enemy champion.', true, 'count', false, 'fighting'),
  ('skillshotsDodged', 'Skillshots dodged', 'All enemy skillshots dodged.', true, 'count', false, 'fighting'),
  ('teamDamagePercentage', 'Damage share', 'Share of the team’s damage to champions.', true, 'percent', false, 'fighting'),
  ('damageTakenOnTeamPercentage', 'Damage taken share', 'Share of the damage the team took.', true, 'percent', false, 'fighting'),
  ('tripleKills', 'Triple kills', 'Three kills in quick succession.', false, 'count', false, 'fighting'),
  ('quadraKills', 'Quadra kills', 'Four kills in quick succession.', false, 'count', false, 'fighting'),
  ('pentaKills', 'Pentakills', 'The whole enemy team in quick succession.', false, 'count', false, 'fighting'),
  ('goldPerMinute', 'Gold per minute', 'Gold earned per minute.', true, 'rate', false, 'lane'),
  ('laneMinionsFirst10Minutes', 'Minions by 10 min', 'Lane minions killed in the first 10 minutes.', true, 'count', false, 'lane'),
  ('maxCsAdvantageOnLaneOpponent', 'Biggest CS lead', 'The largest lead in minions and monsters over the lane opponent.', true, 'count', false, 'lane'),
  ('maxLevelLeadLaneOpponent', 'Biggest level lead', 'The largest lead in levels over the lane opponent.', true, 'count', false, 'lane'),
  ('controlWardsPlaced', 'Control wards', 'Control wards placed.', true, 'count', false, 'lane')
-- Two of these were there but hidden, and the admin may have added others. Their names and settings stay.
on conflict (field) do update set shown = true, section = excluded.section;
