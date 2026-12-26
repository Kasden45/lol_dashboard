-- Titles handed out every week. The field is a stat, or "lp" for Solo/Duo LP.
create table lol.titles (
  id serial primary key,
  name text not null,
  field text not null,
  highest boolean not null,
  tease text not null default ''
);
insert into lol.titles (name, field, highest, tease) values
  ('Buff thief', 'buffsStolen', true, 'Nothing in the jungle is safe'),
  ('Lone wolf', 'soloKills', true, 'Who needs a team?'),
  ('LP donor', 'lp', false, 'Thank you for your generosity'),
  ('Barely alive', 'survivedSingleDigitHpCount', true, 'It was all calculated'),
  ('Grey screen fan', 'deaths', true, 'Enjoys the view from above'),
  ('Allergic to wards', 'visionScorePerMinute', false, 'The map is overrated'),
  ('Question everything', 'enemyMissingPings', true, '???');

-- Challenges the group can vote for. The score is the total over each player's best games, or all when best is null.
create table lol.challenge_ideas (
  id serial primary key,
  name text not null,
  field text not null references lol.stats on update cascade,
  best int check (best > 0)
);
insert into lol.challenge_ideas (name, field, best) values
  ('Sidestep week', 'dodgeSkillShotsSmallWindow', 5),
  ('Heist week', 'buffsStolen', null),
  ('1v1 me', 'soloKills', 5),
  ('Living dangerously', 'survivedSingleDigitHpCount', null);

-- Each week's challenge, copied from the idea so later edits don't change a week that has started.
create table lol.challenges (
  week date primary key,
  name text not null,
  field text not null,
  best int
);

create table lol.votes (
  week date not null,
  player_id int not null references lol.players on delete cascade,
  idea_id int not null references lol.challenge_ideas on delete cascade,
  primary key (week, player_id)
);

create table lol.settings (
  name text primary key,
  value text not null
);
insert into lol.settings values ('voting', 'on');

-- Winners, kept once a week is over.
create table lol.closed_weeks (
  week date primary key
);
create table lol.winners (
  week date not null references lol.closed_weeks on delete cascade,
  position int not null,
  title text not null,
  is_challenge boolean not null,
  player_id int not null references lol.players on delete cascade,
  why text not null,
  primary key (week, position)
);
