-- Riot leaves some counts out of a game instead of sending 0. With this on, those games count as 0 rather than being skipped.
alter table lol.stats add column missing_zero boolean not null default false;
update lol.stats set missing_zero = true where field in ('teleportTakedowns', 'soloTurretsLategame');
