import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterLink, readFilters } from '../lib/filters.ts'
import { leaderboard, tally, teamGames, type Line, type Player } from '../lib/stats.ts'

const player = (id: number): Player => ({ id, name: `P${id}`, tag: 'EUNE', friend: false })
const line = (playerId: number, match: number, win: boolean, values: Line['values'] = {}, group = 1, teamId = 100): Line => ({
  matchId: `EUN1_${match}`, queueId: 420, endedAt: new Date(match * 1000), playerId, teamId, win, lp: null, champion: 'Ahri', position: 'MIDDLE', values, group,
})
const five = (playerId: number, values: Line['values'], win = true) => [1, 2, 3, 4, 5].map((match) => line(playerId, match, win, values))
const board = (lines: Line[], sort: string, options = {}) =>
  leaderboard([1, 2, 3].map(player), lines, new Map([[1, { change: -5, gained: 20, lost: 25 }], [3, { change: 12, gained: 12, lost: 0 }]]), { sort, total: false, reverse: false, ...options })
const order = (rows: ReturnType<typeof board>) => rows.map((row) => [row.player.id, row.place])

test('players with too few games are listed after the ranking on averages, but ranked on totals', () => {
  const lines = [...five(1, { soloKills: 1 }), ...five(2, { soloKills: 2 }), line(3, 1, true, { soloKills: 30 })]
  assert.deepEqual(order(board(lines, 'solo')), [[2, 1], [1, 2], [3, null]])
  assert.deepEqual(order(board(lines, 'solo', { total: true })), [[3, 1], [2, 2], [1, 3]])
})

test('fewest deaths come first, ties share a place, and reversing keeps the places', () => {
  const lines = [...five(1, { deaths: 4 }), ...five(2, { deaths: 2 }), ...five(3, { deaths: 2 })]
  assert.deepEqual(order(board(lines, 'deaths')), [[2, 1], [3, 1], [1, 3]])
  assert.deepEqual(order(board(lines, 'deaths', { reverse: true })), [[1, 3], [3, 1], [2, 1]])
})

test('LP ranks everyone with a change, whatever their games', () => {
  assert.deepEqual(order(board([], 'lp')), [[3, 1], [1, 2], [2, null]])
})

test('averages skip games where Riot left the field out', () => {
  const lines = [line(1, 1, true, { soloKills: 3 }), line(1, 2, true, { soloKills: null }), line(1, 3, true)]
  assert.equal(board(lines, 'solo')[0].values.solo, 3)
  assert.equal(board(lines, 'solo')[0].values.dodges, null)
})

test('two groups on opposite teams count as two games together', () => {
  const lines = [line(1, 1, true, {}, 2), line(2, 1, true, {}, 2), line(3, 1, false, {}, 2, 200), line(4, 1, false, {}, 2, 200), line(1, 2, true)]
  const games = teamGames(lines)
  assert.deepEqual(games.map((game) => game.lines.map((l) => l.playerId)), [[1, 2], [3, 4]])
  assert.deepEqual(tally(games), { games: 2, won: 1, lost: 1, rate: 50 })
})

test('filters survive a round trip through the address, and nonsense falls back', () => {
  const link = filterLink('/', readFilters({}), { period: 'season', queue: 440, total: true, back: 1 })
  assert.equal(link, '/?period=season&back=1&queue=440&total=true')
  assert.deepEqual(readFilters(Object.fromEntries(new URL(link, 'http://x').searchParams)), { ...readFilters({}), period: 'season', queue: 440, total: true, back: 1 })
  assert.deepEqual(readFilters({ period: 'day', back: '-2', queue: '1', sort: "x'", games: ['a', 'b'] }), readFilters({}))
})
