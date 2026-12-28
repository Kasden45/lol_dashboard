import type { Sql } from './db.ts'
import { OutOfTime, RiotError, type Riot } from './riot.ts'
import { canTotal, isRiotField, isWorkedOut, LEFT_OUT_WHEN_ZERO, type Stat } from './stats.ts'
import { readStats } from './games.ts'
import { saveRanks } from './update.ts'
import { weekStart } from './weekly.ts'

/** A problem to show to the admin as it is. */
export class Problem extends Error {}

/** Looks a player up at Riot, adds them and records their LP at once. The next update loads their games. */
export async function addPlayer(
  sql: Sql, riot: Pick<Riot, 'accountByRiotId' | 'server' | 'ranks'>, riotId: string, kind: 'roster' | 'friend',
): Promise<string> {
  const [, name, tag] = riotId.trim().match(/^([^#]{3,16})#([^#]{2,5})$/) ?? []
  if (!name) throw new Problem('Use the full Riot ID, such as Name#EUNE.')
  try {
    const account = await riot.accountByRiotId(name.trim(), tag.trim())
    const server = await riot.server(account.puuid)
    if (server.toLowerCase() !== 'eun1') throw new Problem(`${account.gameName} plays on ${server.toUpperCase()}, not on EUNE.`)
    const ranks = await riot.ranks(account.puuid)
    const [added] = await sql`
      insert into lol.players (game_name, tag_line, puuid, kind, name_checked_at)
      values (${account.gameName}, ${account.tagLine}, ${account.puuid}, ${kind}, now())
      on conflict do nothing returning id`
    if (!added) throw new Problem(`${account.gameName} is already on the list.`)
    await saveRanks(sql, added.id, ranks, new Date())
    const solo = ranks.find((rank) => rank.queueType === 'RANKED_SOLO_5x5')
    const rank = solo ? `${solo.tier[0]}${solo.tier.slice(1).toLowerCase()} ${solo.rank}, ${solo.leaguePoints} LP in Solo/Duo` : 'unranked in Solo/Duo'
    return `Added ${account.gameName}#${account.tagLine}, ${rank}. Their games start loading within 10 minutes.`
  } catch (error) {
    if (error instanceof RiotError && error.status === 404) throw new Problem('Riot has no League player with that ID. Check the name and the tag.')
    if (error instanceof OutOfTime || (error instanceof RiotError && error.status === 429)) {
      throw new Problem('Riot’s request limit is used up for the moment. Try again in two minutes.')
    }
    if (error instanceof RiotError) throw new Problem(`Riot answered with error ${error.status}. Try again later.`)
    throw error
  }
}

/** Removes a player with their games and LP history, which can't be downloaded again. */
export async function removePlayer(sql: Sql, id: number) {
  await sql.begin(async (tx) => {
    await tx`delete from lol.players where id = ${id}`
    await tx`delete from lol.matches m where not exists (select from lol.player_matches where match_id = m.id)`
  })
}

export type PlayerStatus = {
  id: number; name: string; tag: string; kind: 'roster' | 'friend'; error: string | null
  games: number; oldest: Date | null; waiting: number; failed: number; listed: boolean
}

export async function readPlayerStatus(sql: Sql): Promise<PlayerStatus[]> {
  return sql<PlayerStatus[]>`
    select p.id, p.game_name as name, p.tag_line as tag, p.kind, p.last_error as error,
      g.games, g.oldest, w.waiting, w.failed, exists (select from lol.match_lists where player_id = p.id) as listed
    from lol.players p
    cross join lateral (
      select count(*)::int as games, min(m.ended_at) as oldest
      from lol.player_matches pm join lol.matches m on m.id = pm.match_id where pm.player_id = p.id
    ) g
    cross join lateral (
      select count(*) filter (where retry_at is not null)::int as waiting, count(*) filter (where retry_at is null)::int as failed
      from lol.pending_matches where player_id = p.id
    ) w
    order by p.kind desc, lower(p.game_name)`
}

export type NewField = { field: string; inChallenges: boolean }

/** Number fields in recent games that aren't stats yet. */
export async function readNewFields(sql: Sql): Promise<NewField[]> {
  return sql<NewField[]>`
    with recent as materialized (select data from lol.player_matches order by match_id desc limit 60),
    fields as (
      select key, value, false as in_challenges from recent, jsonb_each(data)
      union all
      select key, value, true from recent, jsonb_each(data -> 'challenges')
    )
    select key as field, bool_and(in_challenges) as "inChallenges" from fields
    where jsonb_typeof(value) = 'number' and key ~ '^[A-Za-z0-9_]+$' and key not in (select field from lol.stats)
    group by key order by lower(key)`
}

/** Turns a field such as turretPlatesTaken into "Turret plates taken". */
export const labelFor = (field: string) => {
  const words = field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words[0].toUpperCase() + words.slice(1)
}

export async function addStat(sql: Sql, field: string) {
  const found = (await readNewFields(sql)).find((one) => one.field === field)
  if (!found) throw new Problem('That field isn’t in the recent games.')
  await sql`
    insert into lol.stats (field, label, in_challenges, style, missing_zero)
    values (${field}, ${labelFor(field)}, ${found.inChallenges}, 'count', ${LEFT_OUT_WHEN_ZERO.includes(field)}) on conflict do nothing`
}

export async function saveStat(sql: Sql, stat: Omit<Stat, 'inChallenges'>) {
  const label = stat.label.trim()
  if (!label || label.length > 40) throw new Problem('A stat needs a name of up to 40 characters.')
  await sql`
    update lol.stats set label = ${label}, what = ${stat.what.trim().slice(0, 200)}, low = ${stat.low}, shown = ${stat.shown}, section = ${stat.section},
      missing_zero = ${stat.missingZero && isRiotField(stat.field)},
      style = ${isWorkedOut(stat.field) ? sql`style` : stat.style}
    where field = ${stat.field}`
}

export type Season = { name: string; day: string }

export async function readSeasons(sql: Sql): Promise<Season[]> {
  return sql<Season[]>`select name, to_char(starts_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD') as day from lol.seasons order by starts_at desc`
}

/** Adds a season or moves its start. Riot opens seasons at noon, server time. */
export async function saveSeason(sql: Sql, name: string, day: string) {
  if (!/^[\w .-]{1,20}$/.test(name.trim())) throw new Problem('Give the season a short name, such as 2027.')
  if (!/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) throw new Problem('Choose the day the season starts.')
  const startsAt = sql`(${day}::text::date + time '12:00') at time zone 'Europe/Warsaw'`
  const [taken] = await sql`select from lol.seasons where starts_at = ${startsAt} and name <> ${name.trim()}`
  if (taken) throw new Problem('Another season already starts that day.')
  await sql`insert into lol.seasons values (${name.trim()}, ${startsAt}) on conflict (name) do update set starts_at = excluded.starts_at`
}

const shortName = (name: string) => {
  if (!name.trim() || name.trim().length > 40) throw new Problem('Give it a name of up to 40 characters.')
  return name.trim()
}

/** Adds a weekly title, or changes the one with this ID. */
export async function saveTitle(sql: Sql, id: number | null, title: { name: string; field: string; highest: boolean; tease: string }) {
  const row = { name: shortName(title.name), field: title.field, highest: title.highest, tease: title.tease.trim().slice(0, 100) }
  if (row.field !== 'lp' && !(await readStats(sql)).some((stat) => stat.field === row.field)) throw new Problem('Choose a stat from the list.')
  if (id === null) await sql`insert into lol.titles ${sql([row])}`
  else await sql`update lol.titles set name = ${row.name}, field = ${row.field}, highest = ${row.highest}, tease = ${row.tease} where id = ${id}`
}

/** Adds a challenge idea, or changes the one with this ID. */
export async function saveIdea(sql: Sql, id: number | null, idea: { name: string; field: string; best: number | null }) {
  const name = shortName(idea.name)
  const stat = (await readStats(sql)).find((stat) => stat.field === idea.field)
  if (!stat || !canTotal(stat)) throw new Problem('Choose a stat that can be added up.')
  if (idea.best !== null && !(Number.isInteger(idea.best) && idea.best > 0)) throw new Problem('Choose how many games count.')
  if (id === null) await sql`insert into lol.challenge_ideas (name, field, best) values (${name}, ${idea.field}, ${idea.best})`
  else await sql`update lol.challenge_ideas set name = ${name}, field = ${idea.field}, best = ${idea.best} where id = ${id}`
}

export async function removeIdea(sql: Sql, id: number) {
  const [{ left }] = await sql`select count(*)::int as left from lol.challenge_ideas`
  if (left < 2) throw new Problem('Keep at least one challenge, or there is nothing to play next week.')
  await sql`delete from lol.challenge_ideas where id = ${id}`
}

/** Sets the challenge for this week (0) or next week (1). Without an idea, next week goes back to the vote. */
export async function pickChallenge(sql: Sql, weeksFromNow: 0 | 1, ideaId: number | null) {
  const week = await weekStart(sql, weeksFromNow)
  if (ideaId === null) {
    if (weeksFromNow === 0) throw new Problem('Choose a challenge for this week.')
    await sql`delete from lol.challenges where week = ${week}::text::date`
    return
  }
  await sql`
    insert into lol.challenges (week, name, field, best) select ${week}::text::date, name, field, best from lol.challenge_ideas where id = ${ideaId}
    on conflict (week) do update set name = excluded.name, field = excluded.field, best = excluded.best`
}
