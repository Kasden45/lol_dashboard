import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { connect, type Sql } from '../lib/db.ts'
import { readLatest, readLines, readLp, readRange } from '../lib/games.ts'
import { migrate } from '../lib/migrate.ts'
import { saveMatch, saveRanks } from '../lib/update.ts'

let sql: Sql
before(async () => {
  sql = connect(process.env.TEST_DATABASE_URL)
  await sql`drop schema if exists lol cascade`
  await migrate(sql)
  await sql`insert into lol.players (game_name, tag_line) values ('Ann', 'EUNE'), ('Bob', 'EUNE')`
})
after(() => sql.end())

test('weeks start on Monday in Warsaw, also when the clocks change', async () => {
  const range = await readRange(sql, { period: 'week', back: 0 }, new Date('2026-10-25T12:00Z'))
  assert.equal(range.from.toISOString(), '2026-10-18T22:00:00.000Z')
  assert.equal(range.to.toISOString(), '2026-10-25T23:00:00.000Z')
  const last = await readRange(sql, { period: 'week', back: 1 }, new Date('2026-10-26T12:00Z'))
  assert.equal(last.from.toISOString(), range.from.toISOString())
})

test('a past season ends where the next one starts', async () => {
  const range = await readRange(sql, { period: 'season', back: 1 }, new Date('2026-06-01T00:00Z'))
  assert.equal(range.name, 'season 2025')
  assert.equal(range.to.toISOString(), '2026-01-08T11:00:00.000Z')
})

test('a range says which days it covers', async () => {
  const dates = async (period: 'week' | 'month' | 'season', back: number, now: string) =>
    (await readRange(sql, { period, back }, new Date(now))).dates.replace(/\s/g, ' ')
  assert.equal(await dates('week', 1, '2026-12-28T12:00Z'), '21 – 27 Dec 2026')
  assert.equal(await dates('week', 0, '2026-12-28T12:00Z'), '28 Dec 2026 – 3 Jan 2027')
  // Already Monday the 1st in Warsaw, but still Sunday in UTC.
  assert.equal(await dates('week', 0, '2027-01-31T23:30Z'), '1 – 7 Feb 2027')
  assert.equal(await dates('month', 0, '2027-01-31T23:30Z'), 'February 2027')
  assert.equal(await dates('season', 0, '2026-06-01T00:00Z'), 'Season 2026, since 8 Jan 2026')
  assert.equal(await dates('season', 1, '2026-06-01T00:00Z'), 'Season 2025, 9 Jan 2025 – 8 Jan 2026')
})

test('a custom period covers both of its days in full, in Warsaw time', async () => {
  const range = await readRange(sql, { period: 'custom', back: 0, from: '2026-10-24', to: '2026-10-25' })
  assert.equal(range.from.toISOString(), '2026-10-23T22:00:00.000Z')
  assert.equal(range.to.toISOString(), '2026-10-25T23:00:00.000Z')
  assert.equal((await readRange(sql, { period: 'custom', back: 0, from: '2026-12-05', to: '2026-12-05' })).dates, '5 Dec 2026')
})

test('games come with their stats, group size and LP, and remakes are left out', async () => {
  const ended = new Date('2026-12-23T12:00Z')
  const match = (id: string, remake: boolean) => ({
    metadata: { matchId: id },
    info: {
      queueId: 420, gameStartTimestamp: ended.getTime() - 1000, gameEndTimestamp: ended.getTime(), gameDuration: 1, gameVersion: '16',
      participants: ['a', 'b'].map((puuid) => ({
        puuid, teamId: 100, win: true, gameEndedInEarlySurrender: remake, championName: 'Ahri', teamPosition: 'MIDDLE', kills: 3, deaths: 1, assists: 2,
        ...(puuid === 'a' && { challenges: { soloKills: 2, unknown: 1 } }),
      })),
    },
  })
  const ids = new Map([['a', 1], ['b', 2]])
  await saveMatch(sql, match('EUN1_1', false), ids)
  await saveMatch(sql, match('EUN1_2', true), ids)
  const rank = (leaguePoints: number, wins: number) => [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'I', leaguePoints, wins, losses: 0 }]
  await saveRanks(sql, 1, rank(10, 1), new Date('2026-12-23T11:00Z'))
  await saveRanks(sql, 1, rank(31, 2), new Date('2026-12-23T12:05Z'))
  await sql`update lol.rank_readings set match_id = 'EUN1_1' where wins = 2`

  const range = await readRange(sql, { period: 'week', back: 0 }, new Date('2026-12-26T12:00Z'))
  const lines = (await readLines(sql, range, { queue: null, games: 'together' })).sort((a, b) => a.playerId - b.playerId)
  assert.deepEqual(lines.map((line) => [line.matchId, line.group, line.lp, line.values.soloKills, line.values.kills]), [['EUN1_1', 2, 21, 2, 3], ['EUN1_1', 2, null, null, 3]])
  assert.equal((await readLines(sql, range, { queue: 440, games: 'all' })).length, 0)
  assert.equal((await readLines(sql, range, { queue: null, games: 'five' })).length, 0)
  assert.deepEqual((await readLp(sql, range, 'RANKED_SOLO_5x5')).byPlayer, new Map([[1, { change: 21, gained: 21, lost: 0 }]]))
})

test('the latest game is found with its season, for a queue, a player or a group', async () => {
  const ended = new Date('2025-10-19T20:00Z')
  await saveMatch(sql, {
    metadata: { matchId: 'EUN1_3' },
    info: {
      queueId: 700, gameStartTimestamp: ended.getTime() - 1000, gameEndTimestamp: ended.getTime(), gameDuration: 1, gameVersion: '15',
      participants: [{ puuid: 'a', teamId: 100, win: true }],
    },
  }, new Map([['a', 1]]))
  const [{ back }] = await sql`select count(*)::int as back from lol.seasons where starts_at > ${ended} and starts_at <= now()`
  assert.deepEqual({ ...await readLatest(sql, { queue: 700, games: 'all' }, 1) }, { endedAt: ended, seasonsBack: back })
  assert.equal(await readLatest(sql, { queue: 700, games: 'all' }, 2), null)
  assert.equal(await readLatest(sql, { queue: 700, games: 'together' }), null)
  assert.equal((await readLatest(sql, { queue: null, games: 'together' }, 2))?.endedAt.toISOString(), '2026-12-23T12:00:00.000Z')
})
