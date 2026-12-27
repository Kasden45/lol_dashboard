import type { Sql } from './db.ts'
import { QUEUES, type ActiveGame, type Riot } from './riot.ts'
import { POSITIONS } from './stats.ts'

/** A tracked player in a live game. */
export type LivePlayer = {
  id: number
  name: string
  /** Null when the player hides their name, because Riot then doesn't say which champion is theirs. */
  champion: string | null
  /** Riot doesn't give positions for live games, so this is a guess. Null when there is nothing to go by. */
  position: string | null
  rank: { tier: string; division: string; lp: number } | null
  /** This season on this champion. */
  record: { won: number; lost: number } | null
}
/** `others` are the champions of everyone else, without any whose name isn't known. */
export type LiveTeam = { id: number; players: LivePlayer[]; others: string[] }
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

const SMITE = 11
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
export async function checkLive(sql: Sql, riot: Pick<Riot, 'activeGame'>, championNames: () => Promise<Map<number, string>>): Promise<Live | null> {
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
  const games = found.size ? await describe(sql, [...found.values()], players, championNames) : []
  await sql`update lol.live set checked_at = now(), games = ${sql.json(games)}, missed = ${sql.json(missed)}`
  return readLive(sql)
}

type Tracked = { id: number; game_name: string; puuid: string }
type Past = { player_id: number; champion_id: number; champion: string; position: string; won: number; lost: number; season_won: number; season_lost: number }

async function describe(
  sql: Sql, found: { game: ActiveGame; asked: Set<number> }[], players: Tracked[], championNames: () => Promise<Map<number, string>>,
): Promise<LiveGame[]> {
  const [past, ranks, names] = await Promise.all([
    sql<Past[]>`
      select p.player_id, d."championId" as champion_id, max(d."championName") as champion, d."teamPosition" as position,
        count(*) filter (where p.win)::int as won, count(*) filter (where not p.win)::int as lost,
        count(*) filter (where p.win and m.ended_at >= s.start)::int as season_won,
        count(*) filter (where not p.win and m.ended_at >= s.start)::int as season_lost
      from lol.player_matches p join lol.matches m on m.id = p.match_id
      cross join lateral jsonb_to_record(p.data) as d("championId" int, "championName" text, "teamPosition" text)
      cross join (select max(starts_at) as start from lol.seasons where starts_at <= now()) s
      where not m.remake group by 1, 2, 4`,
    sql<{ player_id: number; queue_type: string; tier: string; division: string; lp: number }[]>`
      select distinct on (player_id, queue_type) player_id, queue_type, tier, division, lp
      from lol.rank_readings order by player_id, queue_type, read_at desc`,
    championNames().catch((error) => {
      console.error('Champion names:', error instanceof Error ? error.message : error)
      return new Map<number, string>()
    }),
  ])
  // The group's own games also name champions, for when Riot's list can't be read.
  const championName = (id: number) => names.get(id) ?? past.find((row) => row.champion_id === id)?.champion

  return found.map(({ game, asked }) => {
    const ladder = QUEUES.find((queue) => queue.id === game.gameQueueConfigId)?.ladder
    const teams = [...new Set(game.participants.map((one) => one.teamId))].sort((a, b) => a - b).map((teamId): LiveTeam => {
      const members = game.participants.filter((one) => one.teamId === teamId)
      const ours = members.flatMap((member) => {
        const player = players.find((player) => player.puuid === member.puuid)
        return player ? [{ player, member }] : []
      })
      const positions = game.mapId === SUMMONERS_RIFT
        ? guessPositions(ours.map(({ player, member }) => ({
          smite: member.spell1Id === SMITE || member.spell2Id === SMITE,
          past: past.filter((row) => row.player_id === player.id)
            .map((row) => ({ position: row.position, games: row.won + row.lost, sameChampion: row.champion_id === member.championId })),
        })))
        : []
      return {
        id: teamId,
        players: ours.map(({ player, member }, index) => {
          const same = past.filter((row) => row.player_id === player.id && row.champion_id === member.championId)
          const won = same.reduce((sum, row) => sum + row.season_won, 0)
          const lost = same.reduce((sum, row) => sum + row.season_lost, 0)
          const rank = ranks.find((row) => row.player_id === player.id && row.queue_type === ladder)
          return {
            id: player.id, name: player.game_name, champion: championName(member.championId) ?? 'Unknown champion', position: positions[index] ?? null,
            rank: rank ? { tier: rank.tier, division: rank.division, lp: rank.lp } : null,
            record: won + lost ? { won, lost } : null,
          }
        }),
        others: members.filter((member) => !ours.some((one) => one.member === member)).flatMap((member) => championName(member.championId) ?? []),
      }
    })
    const seen = new Set(teams.flatMap((team) => team.players.map((player) => player.id)))
    return {
      id: String(game.gameId), queue: liveQueueName(game.gameQueueConfigId), startedAt: game.gameStartTime || null, teams,
      hidden: players.filter((player) => asked.has(player.id) && !seen.has(player.id)).map((player) => ({ id: player.id, name: player.game_name })),
    }
  }).sort((a, b) => (b.startedAt ?? Infinity) - (a.startedAt ?? Infinity) || a.id.localeCompare(b.id))
}

type Guess = { smite: boolean; past: { position: string; games: number; sameChampion: boolean }[] }

/**
 * The likeliest position for each teammate, all different. Smite means jungle.
 * Otherwise it goes by where they played before, and above all by where they played this champion.
 */
export function guessPositions(team: Guess[]): (string | null)[] {
  const all = Object.keys(POSITIONS)
  const scores = team.map(({ smite, past }) => {
    const share = (position: string, games: Guess['past']) => {
      const known = games.filter((one) => one.position in POSITIONS)
      const total = known.reduce((sum, one) => sum + one.games, 0)
      return total ? known.filter((one) => one.position === position).reduce((sum, one) => sum + one.games, 0) / total : 0
    }
    const same = past.filter((one) => one.sameChampion)
    return all.map((position) => (smite === (position === 'JUNGLE') ? 0 : -10) + share(position, past) + 2 * share(position, same))
  })
  let best: { score: number; places: number[] } = { score: -Infinity, places: [] }
  const place = (places: number[], score: number) => {
    if (places.length === team.length) {
      if (score > best.score) best = { score, places }
      return
    }
    all.forEach((_, index) => {
      if (!places.includes(index)) place([...places, index], score + scores[places.length][index])
    })
  }
  place([], 0)
  // Without Smite or a game in that position there is no reason to name one.
  return team.map(({ smite, past }, index) => {
    const position = all[best.places[index]]
    return position && (smite ? position === 'JUNGLE' : past.some((one) => one.position === position)) ? position : null
  })
}
