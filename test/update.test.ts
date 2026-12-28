import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { connect, type Sql } from '../lib/db.ts'
import { addRoster, migrate, scheduleUpdates } from '../lib/migrate.ts'
import { OutOfTime, RiotError, type Match, type RankEntry, type Timeline } from '../lib/riot.ts'
import { creditMatches, saveMatch, saveRanks, update, type RiotSource } from '../lib/update.ts'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('Set TEST_DATABASE_URL to an empty database. The tests delete its lol schema.')

let sql: Sql
before(async () => {
  sql = connect(url)
  await sql`drop schema if exists lol cascade`
  assert.deepEqual(await migrate(sql), ['001_init.sql', '002_seasons.sql', '003_stats.sql', '004_weekly.sql', '005_more_stats.sql', '006_live.sql', '007_positions.sql', '008_farm_stats.sql', '009_timelines.sql', '010_missing_zero.sql', '011_lane_differences.sql'])
})
after(() => sql.end())
beforeEach(async () => {
  await sql`truncate lol.players, lol.matches, lol.update_runs restart identity cascade`
  await sql`update lol.update_lock set locked_until = '-infinity'`
})

const at = (minute: number) => new Date(Date.now() - 60 * 60_000 + minute * 60_000)
const rank = (tier: string, division: string, lp: number, wins: number, losses: number, queueType = 'RANKED_SOLO_5x5'): RankEntry =>
  ({ queueType, tier, rank: division, leaguePoints: lp, wins, losses })
const game = (id: string, endedAt: Date, players: [puuid: string, team: number, win: boolean][], queueId = 420, remake = false): Match => ({
  metadata: { matchId: id },
  info: {
    queueId, gameStartTimestamp: endedAt.getTime() - 1_800_000, gameEndTimestamp: endedAt.getTime(), gameDuration: 1800, gameVersion: '16.24',
    participants: players.map(([puuid, teamId, win]) => ({ puuid, teamId, win, gameEndedInEarlySurrender: remake, challenges: { soloKills: 2 } })),
  },
})
const changes = () => sql`select lp_change, games, match_id from lol.lp_changes order by read_at, queue_type`.then((rows) => rows.map((row) => ({ ...row })))

/** A stand-in for Riot with two players, Ann and Bob, whose IDs start with the current key's name. */
function fakeRiot(matches: Match[] = []) {
  const riot = {
    key: 'one',
    entries: [] as RankEntry[],
    fetched: [] as string[],
    timelines: [] as string[],
    listed: [] as (Date | undefined)[],
    check(puuid: string) {
      if (!puuid.startsWith(riot.key)) throw new RiotError(400, 'x')
    },
    async accountByRiotId(gameName: string, tagLine: string) {
      if (!['Ann', 'Bob'].includes(gameName)) throw new RiotError(404, 'x')
      return { puuid: `${riot.key}-${gameName}`, gameName, tagLine }
    },
    async accountByPuuid(puuid: string) {
      riot.check(puuid)
      return { puuid, gameName: puuid.split('-')[1], tagLine: 'EUNE' }
    },
    async ranks(puuid: string) {
      riot.check(puuid)
      return riot.entries
    },
    async matchIds(puuid: string, queue: number, since?: Date) {
      riot.listed.push(since)
      return matches.filter((m) => m.info.queueId === queue && m.info.participants.some((p) => p.puuid === puuid)).map((m) => m.metadata.matchId)
    },
    async timeline(id: string): Promise<Timeline> {
      riot.timelines.push(id)
      return { info: { frames: [{ timestamp: 1_800_000, events: [], participantFrames: { 1: { currentGold: 250, level: 16, xp: 15_000 } } }] } }
    },
    async match(id: string) {
      riot.fetched.push(id)
      return matches.find((m) => m.metadata.matchId === id)!
    },
  }
  return riot satisfies RiotSource
}

test('LP changes add up across divisions and tiers, and a reading without changes adds no row', async () => {
  await addRoster(sql, 'Ann#EUNE')
  await saveRanks(sql, 1, [rank('GOLD', 'II', 90, 10, 10)], at(0))
  assert.equal(await saveRanks(sql, 1, [rank('GOLD', 'II', 90, 10, 10)], at(10)), 0)
  await saveRanks(sql, 1, [rank('GOLD', 'I', 10, 11, 10)], at(20))
  await saveRanks(sql, 1, [rank('PLATINUM', 'IV', 5, 15, 10)], at(30))
  await saveRanks(sql, 1, [rank('GOLD', 'I', 80, 15, 11)], at(40))
  await saveRanks(sql, 1, [rank('DIAMOND', 'I', 90, 80, 11)], at(50))
  await saveRanks(sql, 1, [rank('MASTER', 'I', 12, 81, 11)], at(51))
  assert.deepEqual((await changes()).map((c) => [c.lp_change, c.games]), [[null, null], [20, 1], [95, 4], [-25, 1], [1210, 65], [22, 1]])
})

test('a season reset is not counted as lost LP', async () => {
  await addRoster(sql, 'Ann#EUNE')
  await saveRanks(sql, 1, [rank('DIAMOND', 'II', 50, 100, 90)], at(0))
  await saveRanks(sql, 1, [rank('EMERALD', 'IV', 0, 3, 2)], at(10))
  await saveRanks(sql, 1, [rank('EMERALD', 'IV', 21, 4, 2)], at(20))
  assert.deepEqual((await changes()).map((c) => c.lp_change), [null, null, 21])
})

test('an LP change is credited to the one match that fits', async () => {
  await addRoster(sql, 'Ann#EUNE')
  const ids = new Map([['a', 1]])
  await saveRanks(sql, 1, [rank('GOLD', 'II', 10, 1, 1), rank('GOLD', 'II', 0, 5, 5, 'RANKED_FLEX_SR')], at(0))
  await saveRanks(sql, 1, [rank('GOLD', 'II', 30, 2, 1), rank('GOLD', 'II', 0, 5, 5, 'RANKED_FLEX_SR')], at(20))
  await saveRanks(sql, 1, [rank('GOLD', 'II', 70, 4, 1)], at(40))
  await saveMatch(sql, game('EUN1_1', at(15), [['a', 100, true]]), ids)
  await saveMatch(sql, game('EUN1_2', at(16), [['a', 100, true]], 440), ids)
  await saveMatch(sql, game('EUN1_3', at(17), [['a', 100, true]], 420, true), ids)
  await saveMatch(sql, game('EUN1_4', at(18), [['a', 100, false]]), ids)
  await saveMatch(sql, game('EUN1_5', at(38), [['a', 100, true]]), ids)
  await creditMatches(sql)
  const solo = (await changes()).filter((c) => c.games !== null)
  assert.deepEqual(solo, [{ lp_change: 20, games: 1, match_id: 'EUN1_1' }, { lp_change: 40, games: 2, match_id: null }])
})

test('an LP change stays uncredited when two matches fit', async () => {
  await addRoster(sql, 'Ann#EUNE')
  await saveRanks(sql, 1, [rank('GOLD', 'II', 10, 1, 1)], at(0))
  await saveRanks(sql, 1, [rank('GOLD', 'II', 30, 2, 1)], at(20))
  for (const id of ['EUN1_1', 'EUN1_2']) await saveMatch(sql, game(id, at(10), [['a', 100, true]]), new Map([['a', 1]]))
  await creditMatches(sql)
  assert.equal((await changes())[1].match_id, null)
})

test('an update saves shared matches once, then only looks for new ones', async () => {
  await addRoster(sql, 'Ann#EUNE, Bob#EUNE')
  const matches = [
    game('EUN1_9', at(0), [['one-Ann', 100, true], ['one-Bob', 100, true], ['stranger', 200, false]], 710),
    game('EUN1_10', at(1), [['one-Bob', 200, false]], 700),
  ]
  const riot = fakeRiot(matches)
  riot.entries = [rank('GOLD', 'II', 90, 10, 10)]
  assert.deepEqual(await update(sql, riot), { players: 2, lpChanges: 2, matchesSaved: 2, matchesWaiting: 0, errors: [] })
  assert.deepEqual(riot.fetched, ['EUN1_10', 'EUN1_9'])
  const rows = await sql`select match_id, player_id, team_id, data from lol.player_matches order by match_id desc, player_id`
  assert.deepEqual(rows.map((r) => [r.match_id, r.player_id, r.team_id]), [['EUN1_9', 1, 100], ['EUN1_9', 2, 100], ['EUN1_10', 2, 200]])
  assert.equal(rows[0].data.challenges.soloKills, 2)
  assert.ok(!('puuid' in rows[0].data))
  assert.ok(riot.listed.every((since) => since === undefined))

  riot.listed = []
  assert.equal((await update(sql, riot))?.matchesSaved, 0)
  assert.equal(riot.fetched.length, 2)
  assert.ok(riot.listed.every((since) => since instanceof Date))
})

test('each match’s timeline is read once and adds to the player’s stats, and a missing one is given up', async () => {
  await addRoster(sql, 'Ann#EUNE')
  const matches = [1, 2, 3].map((n) => game(`EUN1_${n}`, at(n), [['one-Ann', 100, true]], 420, n === 3))
  for (const match of matches) Object.assign(match.info.participants[0], { participantId: 1, pushPings: 2, enemyMissingPings: 3 })
  const riot = fakeRiot(matches)
  const read = riot.timeline
  riot.timeline = async (id) => {
    if (id === 'EUN1_1') throw new RiotError(404, 'x')
    return read(id)
  }
  assert.deepEqual((await update(sql, riot))?.errors, [])
  await update(sql, riot)
  // Remakes don't count anywhere, so theirs is never read.
  assert.deepEqual(riot.timelines, ['EUN1_2'])
  const [saved] = await sql`select data from lol.player_matches where match_id = 'EUN1_2'`
  assert.deepEqual([saved.data.soloDeaths, saved.data.longestWithoutDying, saved.data.unspentGold, saved.data.totalPings], [0, 30, 250, 5])
  assert.deepEqual((await sql`select match_id from lol.pending_timelines`).map((row) => row.match_id), ['EUN1_1'])
  for (let i = 0; i < 4; i++) {
    await sql`update lol.pending_timelines set retry_at = now() where retry_at is not null`
    await update(sql, riot)
  }
  assert.equal((await sql`select retry_at from lol.pending_timelines`)[0].retry_at, null)

  // Someone added later gets the timeline of a match that was already saved.
  await sql`insert into lol.players (game_name, tag_line, puuid) values ('Bob', 'EUNE', 'one-Bob')`
  matches[1].info.participants.push({ puuid: 'one-Bob', teamId: 200, win: false, participantId: 2 })
  await update(sql, riot)
  assert.equal((await sql`select data from lol.player_matches where player_id = 2 and match_id = 'EUN1_2'`)[0].data.soloDeaths, 0)
})

test('a new API key brings new player IDs without losing or repeating anything', async () => {
  await addRoster(sql, 'Ann#EUNE')
  const matches = [game('EUN1_1', at(0), [['one-Ann', 100, true]])]
  const riot = fakeRiot(matches)
  riot.entries = [rank('GOLD', 'II', 90, 10, 10)]
  await update(sql, riot)
  riot.key = 'two'
  matches[0].info.participants[0].puuid = 'two-Ann'
  assert.deepEqual((await update(sql, riot))?.errors, [])
  const [player] = await sql`select puuid, (select count(*)::int from lol.player_matches) as matches from lol.players`
  assert.deepEqual({ ...player }, { puuid: 'two-Ann', matches: 1 })
})

test('one unknown player does not stop the others', async () => {
  await addRoster(sql, 'Nobody#EUNE, Bob#EUNE')
  const riot = fakeRiot()
  riot.entries = [rank('GOLD', 'II', 90, 10, 10)]
  const summary = await update(sql, riot)
  assert.equal(summary?.lpChanges, 1)
  assert.match(summary!.errors[0], /Nobody#EUNE: Riot answered 404/)
  assert.deepEqual((await sql`select last_error is null as ok from lol.players order by id`).map((r) => r.ok), [false, true])
})

test('matches left when time runs out, or that fail, wait for a later update', async () => {
  await addRoster(sql, 'Ann#EUNE')
  const riot = fakeRiot([1, 2, 3].map((n) => game(`EUN1_${n}`, at(n), [['one-Ann', 100, true]])))
  const fetch = riot.match
  riot.match = async (id) => {
    if (id === 'EUN1_3') throw new RiotError(503, 'x')
    if (id === 'EUN1_1') throw new OutOfTime()
    return fetch(id)
  }
  const summary = await update(sql, riot)
  assert.equal(summary?.matchesSaved, 1)
  assert.equal(summary?.matchesWaiting, 2)
  riot.match = fetch
  await sql`update lol.pending_matches set retry_at = now()`
  assert.equal((await update(sql, riot))?.matchesWaiting, 0)
})

test('two updates never run at the same time', async () => {
  await sql`update lol.update_lock set locked_until = now() + interval '1 minute'`
  assert.equal(await update(sql, fakeRiot()), null)
})

test('the roster is only added to an empty database, and the timer is skipped where there is none', async () => {
  assert.equal(await addRoster(sql, 'Ann#EUNE, Two Words#tag,'), 2)
  assert.equal(await addRoster(sql, 'Cid#EUNE'), 0)
  await assert.rejects(scheduleUpdates(sql, "x'; drop"), /Unexpected site address/)
  await sql`truncate lol.players cascade`
  await assert.rejects(addRoster(sql, 'NoTag'), /not a Riot ID/)
})
