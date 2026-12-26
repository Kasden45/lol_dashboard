-- The stats on the leaderboard, edited in the admin panel. "wins" and "kda" are worked out, the rest are Riot fields.
create table lol.stats (
  field text primary key check (field ~ '^[A-Za-z0-9_]+$'),
  label text not null,
  what text not null default '',
  -- Whether the field sits in the player's "challenges".
  in_challenges boolean not null,
  style text not null check (style in ('count', 'minutes', 'rate', 'percent')),
  low boolean not null default false,
  shown boolean not null default true,
  position serial
);
insert into lol.stats (field, label, what, in_challenges, style, low, shown) values
  ('wins', 'Win rate', 'Games won out of games played.', false, 'percent', false, true),
  ('kda', 'KDA', 'Kills plus assists, divided by deaths.', false, 'rate', false, true),
  ('soloKills', 'Solo kills', 'Kills with no help from teammates.', true, 'count', false, true),
  ('dodgeSkillShotsSmallWindow', 'Close dodges', 'Skillshots dodged with very little time to react.', true, 'count', false, true),
  ('buffsStolen', 'Buffs stolen', 'Buffs taken from the enemy’s jungle.', true, 'count', false, true),
  ('survivedSingleDigitHpCount', 'Under 10 HP', 'Fights survived with single-digit health.', true, 'count', false, true),
  ('epicMonsterSteals', 'Objectives stolen', 'Dragons, Barons and similar taken from under the enemy.', true, 'count', false, true),
  ('killParticipation', 'Kill participation', 'Share of the team’s kills they were part of.', true, 'percent', false, true),
  ('damagePerMinute', 'Damage per minute', 'Damage to champions per minute.', true, 'rate', false, true),
  ('visionScorePerMinute', 'Vision per minute', 'Vision score divided by game length.', true, 'rate', false, true),
  ('deaths', 'Deaths', 'Fewer is better.', false, 'count', true, true),
  ('totalTimeSpentDead', 'Minutes dead', 'Time on the grey screen. Fewer is better.', false, 'minutes', true, false),
  ('enemyMissingPings', 'Question pings', 'Enemy missing pings, for whatever reason.', false, 'count', false, false),
  ('killAfterHiddenWithAlly', 'Ambush kills', 'Kills after hiding with a teammate.', true, 'count', false, false),
  ('survivedThreeImmobilizesInFight', 'Stuns survived', 'Fights survived after being held in place three times.', true, 'count', false, false),
  ('killsUnderOwnTurret', 'Kills under own turret', 'Kills near a turret of their own team.', true, 'count', false, false),
  ('outnumberedKills', 'Outnumbered kills', 'Kills while the enemy had more players nearby.', true, 'count', false, false),
  ('skillshotsDodged', 'Skillshots dodged', 'All enemy skillshots dodged.', true, 'count', false, false),
  ('saveAllyFromDeath', 'Allies saved', 'Teammates kept alive with a heal or shield.', true, 'count', false, false);
