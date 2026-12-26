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

/** A stat as the admin panel saves it. "wins" and "kda" are worked out, the others are Riot fields. */
export type Stat = {
  field: string
  label: string
  what: string
  inChallenges: boolean
  style: 'count' | 'minutes' | 'rate' | 'percent'
  /** Fewer is better. */
  low: boolean
  shown: boolean
}

export const isWorkedOut = (field: string) => field === 'wins' || field === 'kda'

/** Can also be shown as a total. */
export const canTotal = (stat: Stat) => stat.style === 'count' || stat.style === 'minutes'

export function sum(lines: Line[], field: string): number {
  return lines.reduce((total, line) => total + (line.values[field] ?? 0), 0)
}

export const winRate = (lines: Line[]) => (lines.length ? (lines.filter((line) => line.win).length / lines.length) * 100 : null)
export const kda = (lines: Line[]) =>
  lines.length ? (sum(lines, 'kills') + sum(lines, 'assists')) / Math.max(1, sum(lines, 'deaths')) : null

export function statValue(stat: Stat, lines: Line[], total: boolean): number | null {
  if (stat.field === 'wins') return winRate(lines)
  if (stat.field === 'kda') return kda(lines)
  // Riot leaves some fields out of some games, and those games don't count towards the average.
  const known = lines.filter((line) => line.values[stat.field] != null)
  if (!known.length) return null
  const scale = stat.style === 'percent' ? 100 : stat.style === 'minutes' ? 1 / 60 : 1
  return (sum(known, stat.field) / (total && canTotal(stat) ? 1 : known.length)) * scale
}

export function formatStat(stat: Stat, value: number, total: boolean): string {
  if (stat.style === 'percent') return `${Math.round(value)}%`
  if (value === 0 || (total && canTotal(stat)) || Math.abs(value) >= 100) return String(Math.round(value))
  // Rare things, such as stolen buffs, need the second decimal to tell players apart.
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
