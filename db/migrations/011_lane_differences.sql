-- "difference" is a lead or a deficit: shown with its sign, and always as an average.
alter table lol.stats drop constraint stats_style_check, add check (style in ('count', 'minutes', 'rate', 'percent', 'best', 'difference'));

insert into lol.stats (field, label, what, in_challenges, style, section) values
  ('levelDifferenceAt10', 'Level diff at 10', 'Levels ahead of the lane opponent at 10 minutes. Below zero is behind.', false, 'difference', 'lane'),
  ('levelDifferenceAt15', 'Level diff at 15', 'Levels ahead of the lane opponent at 15 minutes. Below zero is behind.', false, 'difference', 'lane'),
  ('xpDifferenceAt10', 'XP diff at 10', 'Experience ahead of the lane opponent at 10 minutes. Below zero is behind.', false, 'difference', 'lane'),
  ('xpDifferenceAt15', 'XP diff at 15', 'Experience ahead of the lane opponent at 15 minutes. Below zero is behind.', false, 'difference', 'lane');

-- These replace the biggest level lead. Where the admin uses it for a title or a challenge, it is only hidden.
update lol.stats set shown = false where field = 'maxLevelLeadLaneOpponent';
delete from lol.stats s where field = 'maxLevelLeadLaneOpponent'
  and not exists (select from lol.titles where field = s.field)
  and not exists (select from lol.challenge_ideas where field = s.field)
  and not exists (select from lol.challenges where field = s.field);

-- Timelines aren't stored, so past games need theirs read again. Those that Riot no longer has stay given up.
insert into lol.pending_timelines (match_id) select id from lol.matches where not remake on conflict do nothing;
