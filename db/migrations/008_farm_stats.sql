-- Both are worked out from several Riot fields. The admin may already have a stat with the same name, which then stays.
insert into lol.stats (field, label, what, in_challenges, style, section) values
  ('minionsPerMinute', 'Minions per minute', 'Lane minions and jungle monsters killed per minute.', false, 'rate', 'lane'),
  ('damagePerGold', 'Damage per gold', 'Damage to champions for every gold earned.', false, 'rate', 'lane')
on conflict (field) do nothing;
