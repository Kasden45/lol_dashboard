import type { Sql } from './db.ts'
import { readLines, readLp, readPlayers, readRange, readStats, TIME_ZONE } from './games.ts'
import { canTotal, formatStat, statValue, type Line, type Lp, type Player, type Stat } from './stats.ts'

export type Title = { id: number; name: string; field: string; highest: boolean; tease: string }
export type Idea = { id: number; name: string; field: string; best: number | null }
export type Challenge = Omit<Idea, 'id'>
export type Winner = { title: string; tease: string; player: Player; why: string }
export type Racer = { player: Player; score: number; place: number }

/** An average over fewer games than this can't win a title. */
const TITLE_GAMES = 3

export const signedLp = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)} LP`

/** Who holds each title. A title without a fitting winner, such as a thief who stole nothing, is left out. */
export function titleWinners(titles: Title[], stats: Stat[], players: Player[], lines: Line[], lp: Map<number, Lp>): Winner[] {
  return titles.flatMap((title): Winner[] => {
    const stat = stats.find((stat) => stat.field === title.field)
    if (!stat && title.field !== 'lp') return []
    // Playing a lot should help with the most of something, but not playing shouldn't help with the least.
    const total = stat !== undefined && canTotal(stat) && title.highest
    const scores = players.flatMap((player) => {
      const mine = lines.filter((line) => line.playerId === player.id)
      const value = !stat ? lp.get(player.id)?.change ?? null : total || mine.length >= TITLE_GAMES ? statValue(stat, mine, total) : null
      return value === null ? [] : [{ player, value }]
    })
    const [best] = scores.sort((a, b) => (title.highest ? b.value - a.value : a.value - b.value))
    if (!best || (total && best.value <= 0) || (!stat && (title.highest ? best.value <= 0 : best.value >= 0))) return []
    const why = !stat ? signedLp(best.value)
      : `${stat.label}${!total && canTotal(stat) ? ' per game' : ''}: ${formatStat(stat, best.value, total)}`
    return [{ title: title.name, tease: title.tease, player: best.player, why }]
  })
}

/** Everyone who scored, best first. Ties share a place. */
export function race(challenge: Challenge, stat: Stat, players: Player[], lines: Line[]): Racer[] {
  const scores = players.map((player) => {
    const mine = lines.filter((line) => line.playerId === player.id && line.values[stat.field] != null)
      .sort((a, b) => b.values[stat.field]! - a.values[stat.field]!)
    return { player, score: statValue(stat, mine.slice(0, challenge.best ?? undefined), true) ?? 0 }
  }).filter((racer) => racer.score > 0).sort((a, b) => b.score - a.score || a.player.name.localeCompare(b.player.name))
  return scores.map((racer) => ({ ...racer, place: scores.findIndex((other) => other.score === racer.score) + 1 }))
}

export const challengeRule = (challenge: Challenge, stats: Stat[]) => {
  const label = stats.find((stat) => stat.field === challenge.field)?.label ?? challenge.field
  return `${label}, ${challenge.best === null ? 'all games' : challenge.best === 1 ? 'best game' : `best ${challenge.best} games`}`
}

/** The Monday of a week in Warsaw, as YYYY-MM-DD. */
export async function weekStart(sql: Sql, weeksFromNow = 0, now = new Date()): Promise<string> {
  const [{ week }] = await sql`
    select to_char(date_trunc('week', ${now}::timestamptz at time zone ${TIME_ZONE}) + ${weeksFromNow * 7}::int * interval '1 day', 'YYYY-MM-DD') as week`
  return week
}

export const readTitles = (sql: Sql) => sql<Title[]>`select id, name, field, highest, tease from lol.titles order by id`
export const readIdeas = (sql: Sql) => sql<Idea[]>`select id, name, field, best from lol.challenge_ideas order by id`

export async function readChallenge(sql: Sql, week: string): Promise<Challenge | null> {
  const [challenge] = await sql<Challenge[]>`select name, field, best from lol.challenges where week = ${week}::text::date`
  return challenge ?? null
}

export async function votingIsOn(sql: Sql): Promise<boolean> {
  const [row] = await sql`select value from lol.settings where name = 'voting'`
  return row?.value === 'on'
}

export async function readVotes(sql: Sql, week: string): Promise<{ playerId: number; ideaId: number }[]> {
  return sql<{ playerId: number; ideaId: number }[]>`select player_id as "playerId", idea_id as "ideaId" from lol.votes where week = ${week}::text::date`
}

/** Everything about one week: 0 is this week, 1 is last week. */
export async function readWeek(sql: Sql, back: number, now = new Date()) {
  const [week, range, players, stats, titles] = await Promise.all([
    weekStart(sql, -back, now), readRange(sql, { period: 'week', back }, now), readPlayers(sql), readStats(sql), readTitles(sql),
  ])
  const [lines, lp, challenge] = await Promise.all([
    readLines(sql, range, { queue: null, games: 'all' }, stats), readLp(sql, range, 'RANKED_SOLO_5x5'), readChallenge(sql, week),
  ])
  const stat = stats.find((stat) => stat.field === challenge?.field)
  return {
    week, range, stats, players, challenge, stat,
    winners: titleWinners(titles, stats, players, lines, lp.byPlayer),
    racers: challenge && stat ? race(challenge, stat, players, lines) : [],
  }
}

/** Starts this week's challenge if there is none yet, and keeps last week's winners once it is over. */
export async function turnWeek(sql: Sql, now = new Date()) {
  const week = await weekStart(sql, 0, now)
  // The admin's own choice is already saved. Otherwise the most votes win, then the idea used longest ago.
  await sql`
    insert into lol.challenges (week, name, field, best)
    select ${week}::text::date, name, field, best from lol.challenge_ideas i
    order by
      (select count(*) from lol.votes v where v.idea_id = i.id and v.week = ${week}::text::date and (select value from lol.settings where name = 'voting') = 'on') desc,
      (select max(c.week) from lol.challenges c where c.name = i.name) nulls first, id
    limit 1
    on conflict do nothing`

  const last = await readWeek(sql, 1, now)
  // The last games of a week take a little while to arrive.
  if (now.getTime() < last.range.to.getTime() + 60 * 60_000) return
  await sql.begin(async (tx) => {
    const [closed] = await tx`insert into lol.closed_weeks values (${last.week}::text::date) on conflict do nothing returning week`
    if (!closed) return
    const champions = last.racers.filter((racer) => racer.place === 1).map((racer) => ({
      title: last.challenge!.name, is_challenge: true, player_id: racer.player.id,
      why: `${last.stat!.label}: ${formatStat(last.stat!, racer.score, true)}`,
    }))
    const titled = last.winners.map((winner) => ({ title: winner.title, is_challenge: false, player_id: winner.player.id, why: winner.why }))
    const rows = [...champions, ...titled].map((row, position) => ({ ...row, position }))
    for (const row of rows) {
      await tx`
        insert into lol.winners (week, position, title, is_challenge, player_id, why)
        values (${last.week}::text::date, ${row.position}, ${row.title}, ${row.is_challenge}, ${row.player_id}, ${row.why})`
    }
  })
}

export type PastWinner = { week: string; title: string; isChallenge: boolean; name: string; why: string }

export async function readPastWinners(sql: Sql, weeks = 8): Promise<PastWinner[]> {
  return sql<PastWinner[]>`
    select to_char(w.week, 'YYYY-MM-DD') as week, w.title, w.is_challenge as "isChallenge", p.game_name as name, w.why
    from lol.winners w join lol.players p on p.id = w.player_id
    where w.week in (select week from lol.closed_weeks order by week desc limit ${weeks})
    order by w.week desc, w.position`
}
