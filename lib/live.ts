import type { Champion } from './champions.ts'
import type { Sql } from './db.ts'
import { QUEUES, type ActiveGame, type Riot } from './riot.ts'
import { assignPositions, type Counts } from './positions.ts'
import { POSITIONS } from './stats.ts'

/** A tracked player in a live game. */
export type LivePlayer = {
  id: number
  name: string
  rank: { tier: string; division: string; lp: number } | null
  /** This season on this champion. */
  record: { won: number; lost: number } | null
}
export type LiveMember = {
  /** Null when the name isn't known, which only happens while Riot's champion list can't be read. */
  champion: string | null
  /** The address of the champion's picture. */
  icon: string | null
  /** Worked out, because Riot doesn't give it. Null outside Summoner's Rift. */
  position: string | null
  player: LivePlayer | null
}
/** Teams with positions are in the usual order, from top to support. */
export type LiveTeam = { id: number; members: LiveMember[] }
export type LiveGame = {
  id: string
  queue: string
  /** Null while the game loads. */
  startedAt: number | null
  teams: LiveTeam[]
  /** Players who are in this game but hide their name, so their team is unknown. */
  hidden: { id: number; name: string }[]
}
/** `readAt` is the server's clock, since the clock of a visitor's device can be wrong. */
export type Live = { games: LiveGame[]; missed: string[]; checkedAt: number; readAt: number }

/** How often Riot is asked while someone has the main page open. */
export const CHECK_EVERY = 60_000
/** Older answers are not shown. */
const MAX_AGE = 3 * 60_000

const SUMMONERS_RIFT = 11

const OTHER_QUEUES: Record<number, string> = {
  0: 'Custom game', 400: 'Normal draft', 430: 'Normal blind', 450: 'ARAM', 480: 'Swiftplay', 490: 'Quickplay', 720: 'ARAM Clash',
  870: 'Co-op vs AI', 880: 'Co-op vs AI', 890: 'Co-op vs AI', 900: 'ARURF', 1010: 'ARURF', 1020: 'One for All', 1300: 'Nexus Blitz',
  1400: 'Ultimate Spellbook', 1700: 'Arena', 1710: 'Arena', 1900: 'URF', 2300: 'Brawl', 2400: 'ARAM: Mayhem',
}
const liveQueueName = (id = 0) => QUEUES.find((queue) => queue.id === id)?.name ?? OTHER_QUEUES[id] ?? 'Another mode'

/** The live games as last saved, or null when that is too long ago. */
export async function readLive(sql: Sql, now = Date.now()): Promise<Live | null> {
  const [row] = await sql<{ games: LiveGame[]; missed: string[]; checked_at: Date | null }[]>`select games, missed, checked_at from lol.live`
  if (!row?.checked_at || now - row.checked_at.getTime() > MAX_AGE) return null
  return { games: row.games, missed: row.missed, checkedAt: row.checked_at.getTime(), readAt: now }
}

/** Asks Riot who is playing, unless that was done moments ago. However many people have the page open, Riot is asked once. */
export async function checkLive(sql: Sql, riot: Pick<Riot, 'activeGame'>, readChampions: () => Promise<Map<number, Champion>>): Promise<Live | null> {
  const players = await sql<{ id: number; game_name: string; puuid: string }[]>`
    select id, game_name, puuid from lol.players where puuid is not null order by kind desc, lower(game_name)`
  // One request per player each time. With more than 10 players the checks spread out, to leave requests for the updates.
  const seconds = Math.max(CHECK_EVERY / 1000 - 5, players.length * 6)
  const [claimed] = await sql`
    update lol.live set claimed_at = now() where claimed_at < now() - ${seconds}::int * interval '1 second' returning claimed_at`
  if (!claimed) return readLive(sql)

  const found = new Map<number, { game: ActiveGame; asked: Set<number> }>()
  const missed: string[] = []
  await Promise.all(players.map(async (player) => {
    try {
      const game = await riot.activeGame(player.puuid)
      if (!game) return
      const known = found.get(game.gameId) ?? { game, asked: new Set() }
      known.asked.add(player.id)
      found.set(game.gameId, known)
    } catch (error) {
      console.error('Live game:', error instanceof Error ? error.message : error)
      missed.push(player.game_name)
    }
  }))
  const games = found.size ? await describe(sql, [...found.values()], players, readChampions) : []
  await sql`update lol.live set checked_at = now(), games = ${sql.json(games)}, missed = ${sql.json(missed)}`
  return readLive(sql)
}

type Tracked = { id: number; game_name: string; puuid: string }
type Past = { player_id: number; champion_id: number; champion: string; position: string; games: number; season_won: number; season_lost: number }

async function describe(
  sql: Sql, found: { game: ActiveGame; asked: Set<number> }[], players: Tracked[], readChampions: () => Promise<Map<number, Champion>>,
): Promise<LiveGame[]> {
  const [past, ranks, usual, champions] = await Promise.all([
    sql<Past[]>`
      select p.player_id, d."championId" as champion_id, max(d."championName") as champion, d."teamPosition" as position,
        count(*)::int as games,
        count(*) filter (where p.win and m.ended_at >= s.start)::int as season_won,
        count(*) filter (where not p.win and m.ended_at >= s.start)::int as season_lost
      from lol.player_matches p join lol.matches m on m.id = p.match_id
      cross join lateral jsonb_to_record(p.data) as d("championId" int, "championName" text, "teamPosition" text)
      cross join (select max(starts_at) as start from lol.seasons where starts_at <= now()) s
      where not m.remake group by 1, 2, 4`,
    sql<{ player_id: number; queue_type: string; tier: string; division: string; lp: number }[]>`
      select distinct on (player_id, queue_type) player_id, queue_type, tier, division, lp
      from lol.rank_readings order by player_id, queue_type, read_at desc`,
    sql<{ champion_id: number; position: string; games: number }[]>`select champion_id, position, games from lol.champion_positions`,
    readChampions().catch((error) => {
      console.error('Champions:', error instanceof Error ? error.message : error)
      return new Map<number, Champion>()
    }),
  ])
  // The group's own games also name champions, for when Riot's list can't be read.
  const championName = (id: number) => champions.get(id)?.name ?? past.find((row) => row.champion_id === id)?.champion ?? null

  return found.map(({ game, asked }) => {
    const ladder = QUEUES.find((queue) => queue.id === game.gameQueueConfigId)?.ladder
    const teams = [...new Set(game.participants.map((one) => one.teamId))].sort((a, b) => a - b).map((teamId): LiveTeam => {
      const members = game.participants.filter((one) => one.teamId === teamId)
        .map((one) => ({ ...one, player: players.find((player) => player.puuid === one.puuid) }))
      const own = (playerId: number, championId?: number) => past.filter((row) => row.player_id === playerId && (!championId || row.champion_id === championId))
      const positions = game.mapId === SUMMONERS_RIFT && members.length === 5
        ? assignPositions(members.map(({ player, championId, spell1Id, spell2Id }) => ({
          spells: [spell1Id, spell2Id],
          champion: count(usual.filter((row) => row.champion_id === championId)),
          own: player && { champion: count(own(player.id, championId)), all: count(own(player.id)) },
        })))
        : null
      const described = members.map(({ player, championId }, index): LiveMember => {
        const same = player ? own(player.id, championId) : []
        const won = same.reduce((sum, row) => sum + row.season_won, 0)
        const lost = same.reduce((sum, row) => sum + row.season_lost, 0)
        const rank = player && ranks.find((row) => row.player_id === player.id && row.queue_type === ladder)
        return {
          champion: championName(championId), icon: champions.get(championId)?.icon ?? null, position: positions?.[index] ?? null,
          player: player ? {
            id: player.id, name: player.game_name,
            rank: rank ? { tier: rank.tier, division: rank.division, lp: rank.lp } : null,
            record: won + lost ? { won, lost } : null,
          } : null,
        }
      })
      const order = Object.keys(POSITIONS)
      return { id: teamId, members: positions ? described.sort((a, b) => order.indexOf(a.position!) - order.indexOf(b.position!)) : described }
    })
    const seen = new Set(teams.flatMap((team) => team.members.flatMap((member) => member.player?.id ?? [])))
    return {
      id: String(game.gameId), queue: liveQueueName(game.gameQueueConfigId), startedAt: game.gameStartTime || null, teams,
      hidden: players.filter((player) => asked.has(player.id) && !seen.has(player.id)).map((player) => ({ id: player.id, name: player.game_name })),
    }
  }).sort((a, b) => (b.startedAt ?? Infinity) - (a.startedAt ?? Infinity) || a.id.localeCompare(b.id))
}

/** Adds up games by position. */
function count(rows: { position: string; games: number }[]): Counts {
  const counts: Counts = {}
  for (const { position, games } of rows) counts[position] = (counts[position] ?? 0) + games
  return counts
}
