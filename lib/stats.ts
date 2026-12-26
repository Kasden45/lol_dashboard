/** One tracked player's game. `values` holds the Riot fields that the stats below read. */
export type Line = {
  matchId: string
  queueId: number
  endedAt: Date
  playerId: number
  teamId: number
  win: boolean
  /** LP won or lost, when the change could be linked to this game. */
  lp: number | null
  champion: string
  position: string
  values: Values
  /** Tracked players on the same team, this one included. */
  group: number
}
export type Values = Record<string, number | null>

export type Stat = {
  key: string
  label: string
  what: string
  field: string
  /** Fewer is better. */
  low?: boolean
  /** Can also be shown as a total. */
  count?: boolean
  value: (lines: Line[], total: boolean) => number | null
  format: (value: number, total: boolean) => string
}

const one = (value: number) => value.toFixed(1)
const percent = (value: number) => `${Math.round(value)}%`

export function sum(lines: Line[], field: string): number {
  return lines.reduce((total, line) => total + (line.values[field] ?? 0), 0)
}

/** The average over the games that have the field, since Riot leaves some fields out of some games. */
function perGame(lines: Line[], field: string): number | null {
  const known = lines.filter((line) => line.values[field] != null)
  return known.length ? sum(known, field) / known.length : null
}

/** For things that happen less than once a game. */
const rare: Partial<Stat> = { format: (value, total) => (total ? String(Math.round(value)) : value.toFixed(2)) }

const counted = (key: string, label: string, what: string, field: string, extra: Partial<Stat> = {}): Stat => ({
  key, label, what, field, count: true,
  value: (lines, total) => (total && lines.some((line) => line.values[field] != null) ? sum(lines, field) : perGame(lines, field)),
  format: (value, total) => (total ? String(Math.round(value)) : one(value)),
  ...extra,
})

const rate = (key: string, label: string, what: string, field: string, format: Stat['format'], scale = 1): Stat => ({
  key, label, what, field,
  value: (lines) => {
    const value = perGame(lines, field)
    return value === null ? null : value * scale
  },
  format,
})

export const winRate = (lines: Line[]) => (lines.length ? (lines.filter((line) => line.win).length / lines.length) * 100 : null)
export const kda = (lines: Line[]) =>
  lines.length ? (sum(lines, 'kills') + sum(lines, 'assists')) / Math.max(1, sum(lines, 'deaths')) : null

export const STATS: Stat[] = [
  { key: 'wins', label: 'Win rate', what: 'Games won out of games played.', field: 'win', value: winRate, format: percent },
  { key: 'kda', label: 'KDA', what: 'Kills plus assists, divided by deaths.', field: 'kills, deaths, assists', value: kda, format: one },
  counted('solo', 'Solo kills', 'Kills with no help from teammates.', 'soloKills'),
  counted('dodges', 'Close dodges', 'Skillshots dodged with very little time to react.', 'dodgeSkillShotsSmallWindow'),
  counted('buffs', 'Buffs stolen', 'Buffs taken from the enemy’s jungle.', 'buffsStolen', rare),
  counted('escapes', 'Under 10 HP', 'Fights survived with single-digit health.', 'survivedSingleDigitHpCount', rare),
  counted('steals', 'Objectives stolen', 'Dragons, Barons and similar taken from under the enemy.', 'epicMonsterSteals', rare),
  rate('kp', 'Kill participation', 'Share of the team’s kills they were part of.', 'killParticipation', percent, 100),
  rate('dpm', 'Damage per minute', 'Damage to champions per minute.', 'damagePerMinute', (value) => String(Math.round(value))),
  rate('vision', 'Vision per minute', 'Vision score divided by game length.', 'visionScorePerMinute', one),
  counted('deaths', 'Deaths', 'Fewer is better.', 'deaths', { low: true }),
]

/** Riot fields to read for each game. Those marked true sit in the player's `challenges`. */
export const FIELDS: Record<string, boolean> = {
  kills: false,
  deaths: false,
  assists: false,
  soloKills: true,
  dodgeSkillShotsSmallWindow: true,
  buffsStolen: true,
  survivedSingleDigitHpCount: true,
  epicMonsterSteals: true,
  killParticipation: true,
  damagePerMinute: true,
  visionScorePerMinute: true,
}

/** With fewer games than this, averages say little, so the player is listed below the ranking. */
export const MIN_GAMES = 5

export type Player = { id: number; name: string; tag: string; friend: boolean }
export type Lp = { change: number; gained: number; lost: number }
export type Row = {
  player: Player
  lines: Line[]
  values: Record<string, number | null>
  lp: Lp | null
  /** Null when the player has no value or too few games to be ranked. */
  place: number | null
}

/** Ranks players by one stat, best first. `reverse` turns the ranked rows around but keeps their places. */
export function leaderboard(
  players: Player[], lines: Line[], lp: Map<number, Lp>, options: { sort: string; total: boolean; reverse: boolean },
): Row[] {
  const { sort, total, reverse } = options
  const stat = STATS.find((stat) => stat.key === sort)
  const rows = players.map((player): Row => {
    const mine = lines.filter((line) => line.playerId === player.id)
    return {
      player, lines: mine, lp: lp.get(player.id) ?? null, place: null,
      values: Object.fromEntries(STATS.map((stat) => [stat.key, stat.value(mine, total)])),
    }
  })
  const score = (row: Row) => (stat ? row.values[stat.key] : row.lp && row.lp.change)
  const averaged = stat && !(total && stat.count)
  const canRank = (row: Row) => score(row) !== null && (!averaged || row.lines.length >= MIN_GAMES)
  const ranked = rows.filter(canRank).sort((a, b) => (stat?.low ? score(a)! - score(b)! : score(b)! - score(a)!) || a.player.name.localeCompare(b.player.name))
  ranked.forEach((row, index) => {
    const above = ranked[index - 1]
    row.place = above && score(above) === score(row) ? above.place : index + 1
  })
  if (reverse) ranked.reverse()
  const rest = rows.filter((row) => !canRank(row)).sort((a, b) => b.lines.length - a.lines.length)
  return [...ranked, ...rest]
}

export type TeamGame = { key: string; queueId: number; endedAt: Date; win: boolean; lines: Line[] }

/** Groups lines into games that two or more tracked players won or lost together, newest first. */
export function teamGames(lines: Line[]): TeamGame[] {
  const games = new Map<string, TeamGame>()
  for (const line of lines) {
    if (line.group < 2) continue
    const key = `${line.matchId}-${line.teamId}`
    const game = games.get(key) ?? { key, queueId: line.queueId, endedAt: line.endedAt, win: line.win, lines: [] }
    game.lines.push(line)
    games.set(key, game)
  }
  return [...games.values()].sort((a, b) => b.endedAt.getTime() - a.endedAt.getTime())
}

export type Tally = { games: number; won: number; lost: number; rate: number | null }

export function tally(games: { win: boolean }[]): Tally {
  const won = games.filter((game) => game.win).length
  return { games: games.length, won, lost: games.length - won, rate: games.length ? (won / games.length) * 100 : null }
}
