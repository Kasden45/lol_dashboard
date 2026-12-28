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

/** A stat as the admin panel saves it. Those in WORKED_OUT are worked out, the others are Riot fields. */
export type Stat = {
  field: string
  label: string
  what: string
  inChallenges: boolean
  style: 'count' | 'minutes' | 'rate' | 'percent' | 'best' | 'difference'
  /** Fewer is better. */
  low: boolean
  shown: boolean
  /** Games where Riot leaves the field out count as 0 instead of being skipped. */
  missingZero: boolean
  section: Section
}

/** The groups that stats are sorted into. The leaderboard starts with the main ones. */
export const SECTIONS = { main: 'Main', fighting: 'Fighting', lane: 'Lane and gold', other: 'Other' } as const
export type Section = keyof typeof SECTIONS

/** Riot's names for the positions, in the usual order. */
export const POSITIONS: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' }

/** A rank as people write it. Master and above have no divisions. */
export const rankName = (tier: string, division: string) =>
  `${tier[0]}${tier.slice(1).toLowerCase()}${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tier) ? '' : ` ${division}`}`

type Ratio = { over: string[]; under: string[]; scale: number; decimals: number }

/** Stats that divide one total by another, over all of a player's games, so that a long game counts for more. */
const RATIOS: Record<string, Ratio> = {
  minionsPerMinute: { over: ['totalMinionsKilled', 'neutralMinionsKilled'], under: ['timePlayed'], scale: 60, decimals: 1 },
  damagePerGold: { over: ['totalDamageDealtToChampions'], under: ['goldEarned'], scale: 1, decimals: 2 },
}
/** The Riot fields that the ratios need. */
export const RATIO_FIELDS = Object.values(RATIOS).flatMap(({ over, under }) => [...over, ...under])

const WORKED_OUT = ['wins', 'kda', ...Object.keys(RATIOS)]
export const isWorkedOut = (field: string) => WORKED_OUT.includes(field)

/** Saved with the games by the updates, from timelines or several fields. */
const OWN_FIELDS = ['soloDeaths', 'longestWithoutDying', 'unspentGold', 'totalPings', 'levelDifferenceAt10', 'levelDifferenceAt15', 'xpDifferenceAt10', 'xpDifferenceAt15']
export const isRiotField = (field: string) => !isWorkedOut(field) && !OWN_FIELDS.includes(field)
/** Counts that Riot leaves out when they are 0. New stats from these fields start with missingZero on. */
export const LEFT_OUT_WHEN_ZERO = ['teleportTakedowns', 'soloTurretsLategame']

/** Can also be shown as a total, or as the best game for a record. */
export const canTotal = (stat: Stat) => stat.style === 'count' || stat.style === 'minutes' || stat.style === 'best'

export function sum(lines: Line[], field: string): number {
  return lines.reduce((total, line) => total + (line.values[field] ?? 0), 0)
}

export const winRate = (lines: Line[]) => (lines.length ? (lines.filter((line) => line.win).length / lines.length) * 100 : null)
export const kda = (lines: Line[]) =>
  lines.length ? (sum(lines, 'kills') + sum(lines, 'assists')) / Math.max(1, sum(lines, 'deaths')) : null

export function statValue(stat: Stat, lines: Line[], total: boolean): number | null {
  if (stat.field === 'wins') return winRate(lines)
  if (stat.field === 'kda') return kda(lines)
  if (Object.hasOwn(RATIOS, stat.field)) {
    const { over, under, scale } = RATIOS[stat.field]
    const known = lines.filter((line) => [...over, ...under].every((field) => line.values[field] != null))
    const add = (fields: string[]) => fields.reduce((total, field) => total + sum(known, field), 0)
    return add(under) ? (add(over) / add(under)) * scale : null
  }
  // Riot leaves some fields out of some games. Those games don't count towards the average, unless readLines filled in a 0.
  const known = lines.filter((line) => line.values[stat.field] != null)
  if (!known.length) return null
  if (total && stat.style === 'best') return Math.max(...known.map((line) => line.values[stat.field]!))
  const scale = stat.style === 'percent' ? 100 : stat.style === 'minutes' ? 1 / 60 : 1
  return (sum(known, stat.field) / (total && canTotal(stat) ? 1 : known.length)) * scale
}

export function formatStat(stat: Stat, value: number, total: boolean): string {
  if (stat.style === 'percent') return `${Math.round(value)}%`
  if (stat.style === 'difference') {
    // XP runs into the hundreds, while levels differ by one or two.
    const size = Math.abs(value).toFixed(stat.field.startsWith('xp') ? 0 : 2)
    return `${Number(size) === 0 ? '' : value > 0 ? '+' : '−'}${size}`
  }
  if (Object.hasOwn(RATIOS, stat.field)) return value.toFixed(RATIOS[stat.field].decimals)
  if (value === 0 || (total && canTotal(stat)) || Math.abs(value) >= 100) return String(Math.round(value))
  // Rare things, such as stolen buffs, need more decimals to tell players apart. A pentakill needs the third.
  if (stat.style === 'count' && Math.abs(value) < 0.095) return value.toFixed(3).replace(/0$/, '')
  return value.toFixed(stat.style === 'count' && Math.abs(value) < 1 ? 2 : 1)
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

/** Ranks players by one stat, or by LP when `sort` isn't a stat, best first. `reverse` turns the ranked rows around but keeps their places. */
export function leaderboard(
  players: Player[], lines: Line[], lp: Map<number, Lp>, stats: Stat[], options: { sort: string; total: boolean; reverse: boolean },
): Row[] {
  const { sort, total, reverse } = options
  const stat = stats.find((stat) => stat.field === sort)
  const rows = players.map((player): Row => {
    const mine = lines.filter((line) => line.playerId === player.id)
    return {
      player, lines: mine, lp: lp.get(player.id) ?? null, place: null,
      values: Object.fromEntries(stats.map((stat) => [stat.field, statValue(stat, mine, total)])),
    }
  })
  const score = (row: Row) => (stat ? row.values[stat.field] : row.lp && row.lp.change)
  const averaged = stat && !(total && canTotal(stat))
  const canRank = (row: Row) => score(row) !== null && (!averaged || row.lines.length >= MIN_GAMES)
  const ranked = rows.filter(canRank).sort((a, b) => (stat?.low ? score(a)! - score(b)! : score(b)! - score(a)!) || a.player.name.localeCompare(b.player.name))
  ranked.forEach((row, index) => {
    const above = ranked[index - 1]
    row.place = above && score(above) === score(row) ? above.place : index + 1
  })
  if (reverse) ranked.reverse()
  // Without LP, players are ordered by win rate, those with enough games first.
  const byRate = !stat || stat.field === 'wins'
  const enough = (row: Row) => Number(row.lines.length >= MIN_GAMES)
  const rate = (row: Row) => winRate(row.lines) ?? -1
  const rest = rows.filter((row) => !canRank(row))
    .sort((a, b) => (byRate ? enough(b) - enough(a) || rate(b) - rate(a) : 0) || b.lines.length - a.lines.length)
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

export type Standing = { stat: Stat; value: number; place: number; of: number; others: { player: Player; value: number }[] }

/** How one player compares with everyone who has enough games, stat by stat. Averages per game. */
export function standings(player: Player, players: Player[], lines: Line[], stats: Stat[]): Standing[] {
  const groups = players.map((one) => ({ player: one, mine: lines.filter((line) => line.playerId === one.id) }))
    .filter((group) => group.player.id === player.id || group.mine.length >= MIN_GAMES)
  return stats.flatMap((stat): Standing[] => {
    const known = groups.flatMap((group) => {
      const value = statValue(stat, group.mine, false)
      return value === null ? [] : [{ player: group.player, value }]
    })
    const own = known.find((one) => one.player.id === player.id)
    if (!own) return []
    const better = known.filter((one) => (stat.low ? one.value < own.value : one.value > own.value)).length
    return [{ stat, value: own.value, place: better + 1, of: known.length, others: known.filter((one) => one !== own) }]
  })
}

export type DuelRow = { label: string; a: string; b: string; sizeA: number; sizeB: number; winner: 'a' | 'b' | null }

/** One row of a comparison. Values that read the same are a tie, however small the difference behind them. */
export function duelRow(label: string, a: number, b: number, low: boolean, format: (value: number) => string): DuelRow {
  const [textA, textB] = [format(a), format(b)]
  const largest = Math.max(Math.abs(a), Math.abs(b)) || 1
  return {
    label, a: textA, b: textB, sizeA: (Math.max(0, a) / largest) * 100, sizeB: (Math.max(0, b) / largest) * 100,
    winner: textA === textB ? null : (low ? a < b : a > b) ? 'a' : 'b',
  }
}

export type PositionShare = { position: string; lines: Line[]; share: number }

/** How a player's games split over the positions, in percent. Games where Riot names no position are left out. */
export function positionShares(lines: Line[]): PositionShare[] {
  const known = lines.filter((line) => line.position in POSITIONS)
  return Object.keys(POSITIONS).map((position) => {
    const mine = known.filter((line) => line.position === position)
    return { position, lines: mine, share: known.length ? (mine.length / known.length) * 100 : 0 }
  })
}

export type Pick = { key: string; playerId: number; champion: string; lines: Line[]; record: Tally }

/** With fewer games than this, a win rate on a champion is mostly luck. */
export const MIN_PICK_GAMES = 3

/** Every champion each player played, most played first. "record" puts the best win rates first and too few games last. */
export function picks(lines: Line[], order: 'games' | 'record' | 'net'): Pick[] {
  const groups = new Map<string, Line[]>()
  for (const line of lines) {
    const key = `${line.playerId}-${line.champion}`
    groups.set(key, [...(groups.get(key) ?? []), line])
  }
  const all = [...groups].map(([key, lines]): Pick => ({ key, playerId: lines[0].playerId, champion: lines[0].champion, lines, record: tally(lines) }))
  const rate = (pick: Pick) => (pick.record.games < MIN_PICK_GAMES ? -1 : pick.record.rate!)
  const net = (pick: Pick) => pick.record.won - pick.record.lost
  return all.sort((a, b) =>
    (order === 'record' ? rate(b) - rate(a) : order === 'net' ? net(b) - net(a) : 0)
    || b.record.games - a.record.games || net(b) - net(a) || a.champion.localeCompare(b.champion))
}
