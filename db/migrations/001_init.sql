-- Everything lives in its own schema, which Supabase's public web API does not expose.
create schema if not exists lol;

create table lol.players (
  id serial primary key,
  game_name text not null,
  tag_line text not null,
  -- Riot's player ID. It is different for every API key, so it is looked up again when the key changes.
  puuid text unique,
  kind text not null default 'friend' check (kind in ('roster', 'friend')),
  added_at timestamptz not null default now(),
  name_checked_at timestamptz,
  last_error text
);
create unique index players_riot_id on lol.players (lower(game_name), lower(tag_line));

create table lol.matches (
  id text primary key,
  queue_id int not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_s int not null,
  game_version text not null,
  remake boolean not null
);
create index matches_ended_at on lol.matches (ended_at);

-- One row per tracked player per match. Two players with the same team_id played together.
create table lol.player_matches (
  match_id text not null references lol.matches on delete cascade,
  player_id int not null references lol.players on delete cascade,
  team_id int not null,
  win boolean not null,
  -- Every field Riot returns for the player, so a stat switched on later also covers past games.
  data jsonb not null,
  primary key (match_id, player_id)
);
create index player_matches_player on lol.player_matches (player_id);

-- How far each player's match list has been read, per queue. No row means not read yet.
create table lol.match_lists (
  player_id int not null references lol.players on delete cascade,
  queue_id int not null,
  checked_to timestamptz not null,
  primary key (player_id, queue_id)
);

-- Matches that are listed but not downloaded yet.
create table lol.pending_matches (
  match_id text not null,
  player_id int not null references lol.players on delete cascade,
  history boolean not null,
  attempts int not null default 0,
  last_error text,
  retry_at timestamptz default now(), -- null once given up
  primary key (match_id, player_id)
);

-- One row each time a player's rank, LP, wins or losses change in a queue.
create table lol.rank_readings (
  id bigserial primary key,
  player_id int not null references lol.players on delete cascade,
  queue_type text not null,
  tier text not null,
  division text not null,
  lp int not null,
  wins int not null,
  losses int not null,
  read_at timestamptz not null,
  last_seen_at timestamptz not null,
  -- The match that caused the change, when exactly one could have.
  match_id text,
  unique (player_id, queue_type, read_at),
  unique (player_id, match_id)
);

create table lol.update_runs (
  id bigserial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb
);

create table lol.update_lock (
  only_row boolean primary key default true check (only_row),
  locked_until timestamptz not null default '-infinity'
);
insert into lol.update_lock default values;

create table lol.secrets (
  name text primary key,
  value text not null
);
insert into lol.secrets values ('update', gen_random_uuid()::text || gen_random_uuid()::text);

-- Position on Riot's ladder in LP, so changes add up across divisions. Master and above share one LP scale.
create function lol.ladder_lp(tier text, division text, lp int) returns int
language sql immutable as $$
  select case
    when tier in ('MASTER', 'GRANDMASTER', 'CHALLENGER') then 2800 + lp
    else 400 * (array_position(array['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'], tier) - 1)
       + 100 * (array_position(array['IV', 'III', 'II', 'I'], division) - 1)
       + lp
  end
$$;

-- lp_change is null for a player's first reading and after a season reset, when the win and loss counts start over.
create view lol.lp_changes with (security_invoker = on) as
select id, player_id, queue_type, read_at, previous_seen_at, match_id,
  games, wins_added,
  case when games >= 0 then ladder - previous_ladder end as lp_change
from (
  select r.*,
    lol.ladder_lp(tier, division, lp) as ladder,
    lag(lol.ladder_lp(tier, division, lp)) over w as previous_ladder,
    lag(last_seen_at) over w as previous_seen_at,
    wins + losses - lag(wins + losses) over w as games,
    wins - lag(wins) over w as wins_added
  from lol.rank_readings r
  window w as (partition by player_id, queue_type order by read_at)
) changes;
