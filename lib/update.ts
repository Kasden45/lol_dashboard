import type { Sql } from './db.ts'
import { OutOfTime, QUEUES, RiotError, type Match, type RankEntry, type Riot, type Timeline } from './riot.ts'
import { timelineStats } from './timeline.ts'
import { turnWeek } from './weekly.ts'

/** The parts of the Riot client that an update uses. */
export type RiotSource = Pick<Riot, 'accountByRiotId' | 'accountByPuuid' | 'ranks' | 'match' | 'matchIds' | 'timeline'>

type Player = { id: number; game_name: string; tag_line: string; puuid: string | null; name_checked_at: Date | null }

export type Summary = { players: number; lpChanges: number; matchesSaved: number; matchesWaiting: number; errors: string[] }

const DAY = 24 * 60 * 60 * 1000
const MAX_ATTEMPTS = 8
/** Renewed with every match, so a run that crashed does not block the next ones for long. */
const LOCK = '6 minutes'

/**
 * Reads everyone's rank, then finds and saves their new matches.
 * Returns null when another update is still running.
 */
export async function update(sql: Sql, riot: RiotSource): Promise<Summary | null> {
  const [lock] = await sql`
    update lol.update_lock set locked_until = now() + ${LOCK}::text::interval
    where locked_until < now() returning locked_until`
  if (!lock) return null
  const [run] = await sql`insert into lol.update_runs default values returning id`
  const summary: Summary = { players: 0, lpChanges: 0, matchesSaved: 0, matchesWaiting: 0, errors: [] }
  try {
    const players = await sql<Player[]>`select id, game_name, tag_line, puuid, name_checked_at from lol.players order by id`
    summary.players = players.length
    // LP can't be recovered later, so everyone's rank comes before any match.
    const reached = await forEachPlayer(sql, players, summary, async (player) => {
      const entries = await withPuuid(sql, riot, player, (puuid) => riot.ranks(puuid))
      summary.lpChanges += await saveRanks(sql, player.id, entries, new Date())
    })
    await forEachPlayer(sql, reached, summary, (player) => listMatches(sql, riot, player, player.puuid!))
    await fetchMatches(sql, riot, summary)
    await fetchTimelines(sql, riot, summary)
  } catch (error) {
    if (!(error instanceof OutOfTime)) summary.errors.push(message(error))
  } finally {
    await creditMatches(sql)
    try {
      await turnWeek(sql)
    } catch (error) {
      summary.errors.push(`Weekly titles: ${message(error)}`)
    }
    const [waiting] = await sql`select count(distinct match_id)::int as n from lol.pending_matches where retry_at is not null`
    summary.matchesWaiting = waiting.n
    await sql`update lol.update_runs set finished_at = now(), summary = ${sql.json(summary)} where id = ${run.id}`
    await sql`delete from lol.update_runs where started_at < now() - interval '30 days'`
    await sql`update lol.update_lock set locked_until = '-infinity'`
  }
  return summary
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Returns the players for whom the work succeeded. One player's problem, such as a changed name,
 * must not stop the others. A refused key stops everything.
 */
async function forEachPlayer(sql: Sql, players: Player[], summary: Summary, work: (player: Player) => Promise<void>) {
  const succeeded: Player[] = []
  for (const player of players) {
    let problem: string | null = null
    try {
      await work(player)
      succeeded.push(player)
    } catch (error) {
      if (error instanceof OutOfTime || isKeyProblem(error)) throw error
      problem = message(error)
      summary.errors.push(`${player.game_name}#${player.tag_line}: ${problem}`)
    }
    await sql`update lol.players set last_error = ${problem} where id = ${player.id} and last_error is distinct from ${problem}`
  }
  return succeeded
}

const isKeyProblem = (error: unknown) => error instanceof RiotError && (error.status === 401 || error.status === 403)

/** Calls Riot with the player's ID, looking it up first when it is missing or belongs to an older API key. */
async function withPuuid<T>(sql: Sql, riot: RiotSource, player: Player, call: (puuid: string) => Promise<T>): Promise<T> {
  if (player.puuid) {
    try {
      const result = await call(player.puuid)
      // Riot IDs can change. Keeping them current lets the player be found again after a key change.
      if (!player.name_checked_at || Date.now() - player.name_checked_at.getTime() > DAY) {
        await saveAccount(sql, player, await riot.accountByPuuid(player.puuid))
      }
      return result
    } catch (error) {
      // Riot answers 400 when an ID was made for a different key.
      if (!(error instanceof RiotError && error.status === 400)) throw error
    }
  }
  await saveAccount(sql, player, await riot.accountByRiotId(player.game_name, player.tag_line))
  return call(player.puuid!)
}

async function saveAccount(sql: Sql, player: Player, account: { puuid: string; gameName: string; tagLine: string }) {
  await sql`
    update lol.players set puuid = ${account.puuid}, game_name = ${account.gameName}, tag_line = ${account.tagLine}, name_checked_at = now()
    where id = ${player.id}`
  Object.assign(player, { puuid: account.puuid, game_name: account.gameName, tag_line: account.tagLine, name_checked_at: new Date() })
}

/** Saves a reading for each queue whose rank changed, and returns how many did. */
export async function saveRanks(sql: Sql, playerId: number, entries: RankEntry[], readAt: Date): Promise<number> {
  const ladders: (string | null)[] = QUEUES.map((queue) => queue.ladder)
  let changes = 0
  for (const entry of entries) {
    if (!ladders.includes(entry.queueType)) continue
    const same = await sql`
      update lol.rank_readings set last_seen_at = ${readAt}
      where id = (select id from lol.rank_readings where player_id = ${playerId} and queue_type = ${entry.queueType} order by read_at desc limit 1)
        and tier = ${entry.tier} and division = ${entry.rank} and lp = ${entry.leaguePoints}
        and wins = ${entry.wins} and losses = ${entry.losses}
      returning id`
    if (same.length) continue
    await sql`
      insert into lol.rank_readings (player_id, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at)
      values (${playerId}, ${entry.queueType}, ${entry.tier}, ${entry.rank}, ${entry.leaguePoints}, ${entry.wins}, ${entry.losses}, ${readAt}, ${readAt})`
    changes++
  }
  return changes
}

/** Queues the matches that a player has and the database doesn't. The first time, that is everything Riot still keeps. */
async function listMatches(sql: Sql, riot: RiotSource, player: Player, puuid: string) {
  for (const queue of QUEUES) {
    const startedAt = new Date()
    const [list] = await sql`select checked_to from lol.match_lists where player_id = ${player.id} and queue_id = ${queue.id}`
    // Look back a day further, since a match is listed by its start and can show up late.
    const since = list && new Date(list.checked_to.getTime() - DAY)
    const ids = await riot.matchIds(puuid, queue.id, since)
    await sql.begin(async (tx) => {
      if (ids.length) {
        await tx`
          insert into lol.pending_matches (match_id, player_id, history)
          select id, ${player.id}, ${!list} from unnest(${ids}::text[]) id
          where not exists (select from lol.player_matches where match_id = id and player_id = ${player.id})
          on conflict do nothing`
      }
      await tx`
        insert into lol.match_lists values (${player.id}, ${queue.id}, ${startedAt})
        on conflict (player_id, queue_id) do update set checked_to = excluded.checked_to`
    })
  }
}

/** Downloads waiting matches until none are left or time runs out: new ones first, then history from the newest back. */
async function fetchMatches(sql: Sql, riot: RiotSource, summary: Summary) {
  const tracked = await sql<{ id: number; puuid: string }[]>`select id, puuid from lol.players where puuid is not null`
  const playerIds = new Map(tracked.map((player) => [player.puuid, player.id]))
  for (;;) {
    const [next] = await sql`
      select match_id from lol.pending_matches where retry_at <= now()
      order by history, split_part(match_id, '_', 2)::bigint desc limit 1`
    if (!next) return
    await sql`update lol.update_lock set locked_until = now() + ${LOCK}::text::interval`
    try {
      await saveMatch(sql, await riot.match(next.match_id), playerIds)
      summary.matchesSaved++
    } catch (error) {
      if (error instanceof OutOfTime || isKeyProblem(error)) throw error
      summary.errors.push(`${next.match_id}: ${message(error)}`)
      await sql`
        update lol.pending_matches set attempts = attempts + 1, last_error = ${message(error)},
          retry_at = case when attempts + 1 < ${MAX_ATTEMPTS} then now() + interval '10 minutes' * power(2, attempts) end
        where match_id = ${next.match_id}`
    }
  }
}

/** Reads the timelines of saved matches, newest first. Each is another request, so past games fill in over several updates. */
async function fetchTimelines(sql: Sql, riot: RiotSource, summary: Summary) {
  for (;;) {
    const [next] = await sql`
      select match_id from lol.pending_timelines where retry_at <= now()
      order by split_part(match_id, '_', 2)::bigint desc limit 1`
    if (!next) return
    await sql`update lol.update_lock set locked_until = now() + ${LOCK}::text::interval`
    try {
      await saveTimeline(sql, next.match_id, await riot.timeline(next.match_id))
    } catch (error) {
      if (error instanceof OutOfTime || isKeyProblem(error)) throw error
      // Riot deletes timelines before matches, so one that is gone is not a problem to report.
      const gone = error instanceof RiotError && error.status === 404
      if (!gone) summary.errors.push(`Timeline of ${next.match_id}: ${message(error)}`)
      await sql`
        update lol.pending_timelines set attempts = attempts + 1, last_error = ${message(error)},
          retry_at = case when attempts + 1 < ${gone ? 3 : MAX_ATTEMPTS}::int then now() + interval '10 minutes' * power(2, attempts) end
        where match_id = ${next.match_id}`
    }
  }
}

/** Adds what the timeline tells to each tracked player's stats for the match. */
async function saveTimeline(sql: Sql, matchId: string, timeline: Timeline) {
  await sql.begin(async (tx) => {
    const players = await tx<{ player_id: number; number: number | null; position: string | null }[]>`
      select player_id, (data ->> 'participantId')::int as number, data ->> 'teamPosition' as position from lol.player_matches where match_id = ${matchId}`
    for (const { player_id, number, position } of players) {
      if (number === null) continue
      await tx`
        update lol.player_matches set data = data || ${tx.json(timelineStats(timeline, number, position))}
        where match_id = ${matchId} and player_id = ${player_id}`
    }
    await tx`delete from lol.pending_timelines where match_id = ${matchId}`
  })
}

/** Riot counts each kind of ping by itself. */
const totalPings = (data: Record<string, unknown>) =>
  Object.entries(data).reduce((sum, [field, value]) => (field.endsWith('Pings') && typeof value === 'number' ? sum + value : sum), 0)

/** Saves a match with a row for every tracked player in it. */
export async function saveMatch(sql: Sql, match: Match, playerIds: Map<string, number>) {
  const { matchId } = match.metadata
  const { info } = match
  const mine = info.participants.filter((participant) => playerIds.has(participant.puuid))
  if (!mine.length) throw new Error('No tracked player in this match')
  const endedAt = new Date(info.gameEndTimestamp ?? info.gameStartTimestamp + info.gameDuration * 1000)
  const remake = info.participants.some((participant) => participant.gameEndedInEarlySurrender)
  await sql.begin(async (tx) => {
    const added = await tx`
      insert into lol.matches (id, queue_id, started_at, ended_at, duration_s, game_version, remake)
      values (${matchId}, ${info.queueId}, ${new Date(info.gameStartTimestamp)}, ${endedAt}, ${info.gameDuration}, ${info.gameVersion}, ${remake})
      on conflict do nothing returning id`
    // What everyone in the game played where, to place players in live games.
    const placed = info.participants.filter((one) => one.championId && one.teamPosition)
      .map((one) => ({ championId: one.championId, position: one.teamPosition }))
    if (added.length && !remake && placed.length) {
      await tx`
        insert into lol.champion_positions (champion_id, position, games)
        select "championId", position, count(*) from jsonb_to_recordset(${tx.json(placed as never)}) as t("championId" int, position text)
        group by 1, 2 order by 1, 2
        on conflict (champion_id, position) do update set games = champion_positions.games + excluded.games`
    }
    let news = 0
    for (const { puuid, ...data } of mine) {
      const saved = await tx`
        insert into lol.player_matches (match_id, player_id, team_id, win, data)
        values (${matchId}, ${playerIds.get(puuid)!}, ${data.teamId as number}, ${data.win as boolean}, ${tx.json({ ...data, totalPings: totalPings(data) } as never)})
        on conflict do nothing returning player_id`
      news += saved.length
    }
    // Also when only a player is new, since the timeline is read for each of them.
    if (news && !remake) await tx`insert into lol.pending_timelines (match_id) values (${matchId}) on conflict do nothing`
    await tx`delete from lol.pending_matches where match_id = ${matchId}`
  })
}

/**
 * Links an LP change to the match that caused it, when one game was played between two readings
 * and exactly one unlinked match fits. Other changes stay as a total for the games in between.
 */
export async function creditMatches(sql: Sql) {
  const changes = await sql`
    select id, player_id, queue_type, read_at, previous_seen_at, wins_added from lol.lp_changes
    where games = 1 and match_id is null and read_at > now() - interval '7 days' order by read_at`
  for (const change of changes) {
    const queue = QUEUES.find((queue) => queue.ladder === change.queue_type)!
    // The ladder can lag behind the end of a game, so the match may have ended just before the previous reading.
    const candidates = await sql`
      select m.id from lol.matches m join lol.player_matches p on p.match_id = m.id
      where p.player_id = ${change.player_id} and m.queue_id = ${queue.id} and not m.remake
        and p.win = ${change.wins_added === 1}
        and m.ended_at between ${change.previous_seen_at}::timestamptz - interval '15 minutes' and ${change.read_at}
        and not exists (select from lol.rank_readings r where r.player_id = p.player_id and r.match_id = m.id)
      limit 2`
    if (candidates.length === 1) {
      await sql`update lol.rank_readings set match_id = ${candidates[0].id} where id = ${change.id}`
    }
  }
}
