-- Riot's match data doesn't name the season, so the dates are kept here. Add a row when a new season starts.
create table lol.seasons (
  name text primary key,
  starts_at timestamptz not null unique
);
insert into lol.seasons values
  ('2025', '2025-01-09 12:00 Europe/Warsaw'),
  ('2026', '2026-01-08 12:00 Europe/Warsaw');
