-- The games being played right now, as of the last time someone had the main page open. There is only ever one row.
create table lol.live (
  only_row boolean primary key default true check (only_row),
  claimed_at timestamptz not null default '-infinity',
  checked_at timestamptz,
  games jsonb not null default '[]',
  -- Names of players Riot gave no answer for.
  missed jsonb not null default '[]'
);
insert into lol.live default values;
