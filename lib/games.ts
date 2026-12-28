import type { Sql } from './db.ts'
import type { Filters } from './filters.ts'
import { isWorkedOut, RATIO_FIELDS, type Line, type Lp, type Player, type Stat, type Values } from './stats.ts'

export const TIME_ZONE = 'Europe/Warsaw'

export type Range = {
  from: Date
  to: Date
  /** How a sentence calls it, such as "last week". */
  name: string
  /** The days it covers, such as "21 – 27 Dec 2026". */
  dates: string
  hasEarlier: boolean
}

const formatDay = (date: Date) => date.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'long' })

const shortDay = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric' })

/** The days from one moment until just before another, such as "28 Dec 2026 – 3 Jan 2027". */
export const formatDates = (from: Date, to: Date) => shortDay.formatRange(from, new Date(to.getTime() - 1))

/** The day of a moment on the EUNE server's clock, as YYYY-MM-DD. */
export const dayOf = (date: Date) => date.toLocaleDateString('sv-SE', { timeZone: TIME_ZONE })

/** The dates of a week (Monday to Sunday), month, season or custom period on the EUNE server's clock. */
export async function readRange(sql: Sql, { period, back, from: first, to: last }: Pick<Filters, 'period' | 'back'> & Partial<Filters>, now = new Date()): Promise<Range> {
  const [{ oldest }] = await sql`select min(ended_at) as oldest from lol.matches`
  let range: Omit<Range, 'hasEarlier'>
  if (period === 'season') {
    const seasons = await sql<{ name: string; starts_at: Date }[]>`select name, starts_at from lol.seasons where starts_at <= ${now} order by starts_at desc`
    const index = Math.min(back, seasons.length - 1)
    const { name, starts_at: from } = seasons[index]
    const next = seasons[index - 1]?.starts_at
    range = { from, to: next ?? now, name: `season ${name}`, dates: `Season ${name}, ${next ? formatDates(from, next) : `since ${shortDay.format(from)}`}` }
  } else if (period === 'custom') {
    const [row] = await sql<{ from: Date; to: Date }[]>`
      select ${first!}::text::timestamp at time zone ${TIME_ZONE} as "from", (${last!}::text::timestamp + interval '1 day') at time zone ${TIME_ZONE} as "to"`
    const dates = formatDates(row.from, row.to)
    range = { ...row, name: dates, dates }
  } else {
    const [row] = await sql<{ from: Date; to: Date }[]>`
      select start at time zone ${TIME_ZONE} as "from", (start + ${`1 ${period}`}::text::interval) at time zone ${TIME_ZONE} as "to"
      from (select date_trunc(${period}, ${now}::timestamptz at time zone ${TIME_ZONE}) - ${`${back} ${period}`}::text::interval as start) t`
    const lastDay = new Date(row.to.getTime() - 1)
    const month = row.from.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, month: 'long', year: 'numeric' })
    const name = back === 0 ? `this ${period}`
      : back === 1 ? `last ${period}`
      : period === 'month' ? month
      : `${formatDay(row.from)} to ${formatDay(lastDay)}`
    range = { ...row, name, dates: period === 'month' ? month : formatDates(row.from, row.to) }
  }
  return { ...range, hasEarlier: oldest !== null && oldest < range.from }
}

export async function readPlayers(sql: Sql): Promise<Player[]> {
  const rows = await sql`select id, game_name, tag_line, kind from lol.players order by kind desc, lower(game_name)`
  return rows.map((row) => ({ id: row.id, name: row.game_name, tag: row.tag_line, friend: row.kind === 'friend' }))
}

export async function readStats(sql: Sql): Promise<Stat[]> {
  return sql<Stat[]>`select field, label, what, in_challenges as "inChallenges", style, low, shown, section, missing_zero as "missingZero" from lol.stats order by position`
}

/** Fields that the pages always need, whatever stats are shown. */
const BASE = {
  participant: ['kills', 'deaths', 'assists', ...RATIO_FIELDS],
  challenges: ['soloKills', 'dodgeSkillShotsSmallWindow', 'buffsStolen', 'survivedSingleDigitHpCount'],
}

/** Column definitions for the fields to read. The database only accepts letters, digits and _ in a stat's field. */
function columns(stats: Stat[], challenges: boolean): string {
  const added = stats.filter((stat) => stat.inChallenges === challenges && !isWorkedOut(stat.field)).map((stat) => stat.field)
  return [...new Set([...(challenges ? BASE.challenges : BASE.participant), ...added])].map((field) => `"${field}" float8`).join(', ')
}

/** Everyone's games in a period, newest first. Remakes don't count. */
export async function readLines(sql: Sql, range: Range, filters: Pick<Filters, 'queue' | 'games'>, stats: Stat[] = []): Promise<Line[]> {
  const rows = await sql`
    select m.id, m.queue_id, m.ended_at, p.player_id, p.team_id, p.win, l.lp_change,
      d."championName" as champion, d."teamPosition" as position, to_jsonb(d) - 'challenges' || coalesce(to_jsonb(c), '{}') as values,
      d.challenges is not null as "hasChallenges",
      count(*) over (partition by p.match_id, p.team_id)::int as "group"
    from lol.matches m
    join lol.player_matches p on p.match_id = m.id
    cross join lateral jsonb_to_record(p.data) as d(${sql.unsafe(columns(stats, false))}, "championName" text, "teamPosition" text, challenges jsonb)
    left join lateral jsonb_to_record(d.challenges) as c(${sql.unsafe(columns(stats, true))}) on true
    left join lol.lp_changes l on l.match_id = p.match_id and l.player_id = p.player_id
    where m.ended_at >= ${range.from} and m.ended_at < ${range.to} and not m.remake
      and ${filters.queue ? sql`m.queue_id = ${filters.queue}` : sql`true`}
    order by m.ended_at desc`
  const smallest = { all: 1, together: 2, five: 5 }[filters.games]
  const zeros = stats.filter((stat) => stat.missingZero)
  for (const row of rows) {
    for (const { field, inChallenges } of zeros) {
      // Without any challenges, Riot's data for the game is incomplete, which says nothing about this field.
      if (!inChallenges || row.hasChallenges) row.values[field] ??= 0
    }
  }
  return rows.filter((row) => row.group >= smallest).map((row) => ({
    matchId: row.id, queueId: row.queue_id, endedAt: row.ended_at, playerId: row.player_id, teamId: row.team_id, win: row.win,
    lp: row.lp_change, champion: row.champion, position: row.position, values: row.values as Values, group: row.group,
  }))
}

/** LP won and lost per player on one ladder. Several games between two readings count as one change. */
export async function readLp(sql: Sql, range: Range, ladder: string): Promise<{ byPlayer: Map<number, Lp>; since: Date | null }> {
  const rows = await sql`
    select player_id, sum(lp_change)::int as change,
      coalesce(sum(lp_change) filter (where lp_change > 0), 0)::int as gained,
      coalesce(-sum(lp_change) filter (where lp_change < 0), 0)::int as lost
    from lol.lp_changes
    where queue_type = ${ladder} and read_at >= ${range.from} and read_at < ${range.to} and lp_change is not null
    group by player_id`
  const [{ since }] = await sql`select min(read_at) as since from lol.rank_readings`
  return { byPlayer: new Map(rows.map((row) => [row.player_id, { change: row.change, gained: row.gained, lost: row.lost }])), since }
}

export type LpChange = { readAt: Date; change: number; games: number }

/** One player's LP changes on a ladder, oldest first. */
export async function readLpChanges(sql: Sql, range: Range, playerId: number, ladder: string): Promise<LpChange[]> {
  return sql<LpChange[]>`
    select read_at as "readAt", lp_change as change, games from lol.lp_changes
    where player_id = ${playerId} and queue_type = ${ladder} and read_at >= ${range.from} and read_at < ${range.to} and lp_change is not null
    order by read_at`
}

export type Rank = { ladder: string; tier: string; division: string; lp: number; wins: number; losses: number }

/** A player's latest known rank on each ladder. */
export async function readRanks(sql: Sql, playerId: number): Promise<Rank[]> {
  return sql<Rank[]>`
    select distinct on (queue_type) queue_type as ladder, tier, division, lp, wins, losses
    from lol.rank_readings where player_id = ${playerId} order by queue_type, read_at desc`
}

/** When the latest game for these filters was, whatever the period, and how many seasons ago. */
export async function readLatest(sql: Sql, filters: Pick<Filters, 'queue' | 'games'>, playerId: number | null = null): Promise<{ endedAt: Date; seasonsBack: number } | null> {
  const smallest = { all: 1, together: 2, five: 5 }[filters.games]
  const [game] = await sql<{ endedAt: Date; seasonsBack: number }[]>`
    select m.ended_at as "endedAt", (select count(*)::int from lol.seasons where starts_at > m.ended_at and starts_at <= now()) as "seasonsBack"
    from lol.matches m join lol.player_matches p on p.match_id = m.id
    where not m.remake and ${filters.queue ? sql`m.queue_id = ${filters.queue}` : sql`true`}
      and m.ended_at >= (select min(starts_at) from lol.seasons)
    group by m.id, p.team_id
    having count(*) >= ${smallest} and ${playerId ? sql`bool_or(p.player_id = ${playerId})` : sql`true`}
    order by m.ended_at desc limit 1`
  return game ?? null
}
