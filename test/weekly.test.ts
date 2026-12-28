import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { pickChallenge, Problem, removeIdea, saveIdea, saveTitle } from '../lib/admin.ts'
import { connect, type Sql } from '../lib/db.ts'
import { migrate } from '../lib/migrate.ts'
import type { Line, Player, Stat } from '../lib/stats.ts'
import { saveMatch } from '../lib/update.ts'
import { race, readChallenge, readIdeas, readPastWinners, readWeek, titleWinners, turnWeek, weekStart } from '../lib/weekly.ts'

let sql: Sql
before(async () => {
  sql = connect(process.env.TEST_DATABASE_URL)
  await sql`drop schema if exists lol cascade`
  await migrate(sql)
  await sql`insert into lol.players (game_name, tag_line) values ('Ann', 'EUNE'), ('Bob', 'EUNE')`
})
after(() => sql.end())

const players: Player[] = [1, 2].map((id) => ({ id, name: `P${id}`, tag: 'EUNE', friend: false }))
const stat = (field: string, style: Stat['style'] = 'count'): Stat => ({ field, label: field === 'solo' ? 'Solo kills' : field, what: '', inChallenges: true, style, low: false, shown: false, section: 'main', missingZero: false })
const line = (playerId: number, values: Line['values']): Line => ({
  matchId: String(Math.random()), queueId: 420, endedAt: new Date(), playerId, teamId: 100, win: true, lp: null, champion: '', position: '', values, group: 1,
})
const title = (field: string, highest: boolean) => ({ id: 1, name: field, field, highest, tease: '' })
const winner = (field: string, highest: boolean, lines: Line[], lp = new Map()) =>
  titleWinners([title(field, highest)], [stat('solo'), stat('vision', 'rate')], players, lines, lp).map((w) => [w.player.id, w.why])

test('counts go to the highest total, and nobody wins with nothing', () => {
  assert.deepEqual(winner('solo', true, [line(1, { solo: 3 }), line(2, { solo: 2 }), line(2, { solo: 2 })]), [[2, 'Solo kills: 4']])
  assert.deepEqual(winner('solo', true, [line(1, { solo: 0 })]), [])
  assert.deepEqual(winner('gone', true, [line(1, { solo: 1 })]), [])
})

test('averages and lowest scores need three games', () => {
  const lines = [line(1, { vision: 0.1, solo: 0 }), ...[1, 1, 1].map(() => line(2, { vision: 0.8, solo: 2 }))]
  assert.deepEqual(winner('vision', false, lines), [[2, 'vision: 0.8']])
  assert.deepEqual(winner('solo', false, lines), [[2, 'Solo kills per game: 2.0']])
})

test('only someone who lost LP is the LP donor', () => {
  const lp = (a: number, b: number) => new Map([[1, { change: a, gained: 0, lost: 0 }], [2, { change: b, gained: 0, lost: 0 }]])
  assert.deepEqual(winner('lp', false, [], lp(10, -30)), [[2, '−30 LP']])
  assert.deepEqual(winner('lp', false, [], lp(10, 5)), [])
})

test('the race adds up each player’s best games, and ties share a place', () => {
  const lines = [...[5, 1, 4].map((solo) => line(1, { solo })), line(2, { solo: 9 })]
  assert.deepEqual(race({ name: '', field: 'solo', best: 2 }, stat('solo'), players, lines).map((r) => [r.player.id, r.score, r.place]), [[1, 9, 1], [2, 9, 1]])
  assert.equal(race({ name: '', field: 'solo', best: null }, stat('solo'), players, lines)[0].score, 10)
})

const monday = new Date('2026-12-28T12:00Z')

test('votes decide the next challenge, and winners are saved once after the week ends', async () => {
  const sunday = new Date('2026-12-27T20:00Z')
  await turnWeek(sql, sunday)
  const [first] = await readIdeas(sql)
  assert.equal((await readChallenge(sql, '2026-12-21'))!.name, first.name)
  await sql`insert into lol.votes values ('2026-12-28', 1, 3), ('2026-12-28', 2, 3)`
  const ended = new Date('2026-12-27T19:00Z')
  await saveMatch(sql, {
    metadata: { matchId: 'EUN1_1' },
    info: {
      queueId: 420, gameStartTimestamp: ended.getTime() - 1000, gameEndTimestamp: ended.getTime(), gameDuration: 1, gameVersion: '16',
      participants: [{ puuid: 'a', teamId: 100, win: true, championName: 'Ahri', deaths: 4, challenges: { soloKills: 2, dodgeSkillShotsSmallWindow: 6 } }],
    },
  }, new Map([['a', 1]]))

  await turnWeek(sql, new Date('2026-12-27T23:30Z'))
  assert.equal((await readPastWinners(sql)).filter((w) => w.week === '2026-12-21').length, 0)
  await turnWeek(sql, monday)
  await turnWeek(sql, monday)
  assert.equal((await readChallenge(sql, '2026-12-28'))!.name, '1v1 me')
  assert.deepEqual((await readPastWinners(sql)).map((w) => [w.week, w.title, w.isChallenge, w.name, w.why]), [
    ['2026-12-21', 'Sidestep week', true, 'Ann', 'Close dodges: 6'],
    ['2026-12-21', 'Lone wolf', false, 'Ann', 'Solo kills: 2'],
    ['2026-12-21', 'Grey screen fan', false, 'Ann', 'Deaths: 4'],
  ])
})

test('without votes, the idea that was never used comes next', async () => {
  await turnWeek(sql, new Date('2027-01-04T12:00Z'))
  assert.equal((await readChallenge(sql, '2027-01-04'))!.name, 'Heist week')
})

test('titles and ideas only take stats that work for them', async () => {
  await saveTitle(sql, null, { name: 'LP king', field: 'lp', highest: true, tease: '' })
  await assert.rejects(saveTitle(sql, null, { name: 'X', field: 'nope', highest: true, tease: '' }), Problem)
  await assert.rejects(saveIdea(sql, null, { name: 'X', field: 'wins', best: 5 }), /added up/)
  await saveIdea(sql, 1, { name: 'Dodge week', field: 'skillshotsDodged', best: 1 })
  assert.equal((await readIdeas(sql))[0].name, 'Dodge week')
  for (const id of [1, 2, 3]) await removeIdea(sql, id)
  await assert.rejects(removeIdea(sql, 4), /at least one/)
  assert.equal((await readWeek(sql, 0, new Date('2027-01-05T12:00Z'))).challenge!.name, 'Heist week')
})

// Last, because it clears the week after the real date, which can be one of the weeks above.
test('the admin’s pick wins, and can be given back to the vote', async () => {
  const next = await weekStart(sql, 1)
  await pickChallenge(sql, 1, 4)
  assert.equal((await readChallenge(sql, next))!.name, 'Living dangerously')
  await pickChallenge(sql, 1, null)
  assert.equal(await readChallenge(sql, next), null)
})
