import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterLink, readFilters } from '../lib/filters.ts'
import { isOn, setAll, toggle } from '../lib/columns.ts'
import { duelRow, formatStat, leaderboard, picks, positionShares, standings, statValue, tally, teamGames, type Line, type Player, type Stat } from '../lib/stats.ts'
import { timelineStats } from '../lib/timeline.ts'

const player = (id: number): Player => ({ id, name: `P${id}`, tag: 'EUNE', friend: false })
const stat = (field: string, extra: Partial<Stat> = {}): Stat => ({ field, label: field, what: '', inChallenges: true, style: 'count', low: false, shown: true, section: 'main', missingZero: false, ...extra })
const STATS = [stat('soloKills'), stat('dodges'), stat('deaths', { low: true })]
const line = (playerId: number, match: number, win: boolean, values: Line['values'] = {}, group = 1, teamId = 100): Line => ({
  matchId: `EUN1_${match}`, queueId: 420, endedAt: new Date(match * 1000), playerId, teamId, win, lp: null, champion: 'Ahri', position: 'MIDDLE', values, group,
})
const five = (playerId: number, values: Line['values'], win = true) => [1, 2, 3, 4, 5].map((match) => line(playerId, match, win, values))
const board = (lines: Line[], sort: string, options = {}) =>
  leaderboard([1, 2, 3].map(player), lines, new Map([[1, { change: -5, gained: 20, lost: 25 }], [3, { change: 12, gained: 12, lost: 0 }]]), STATS, { sort, total: false, reverse: false, ...options })
const order = (rows: ReturnType<typeof board>) => rows.map((row) => [row.player.id, row.place])

test('players with too few games are listed after the ranking on averages, but ranked on totals', () => {
  const lines = [...five(1, { soloKills: 1 }), ...five(2, { soloKills: 2 }), line(3, 1, true, { soloKills: 30 })]
  assert.deepEqual(order(board(lines, 'soloKills')), [[2, 1], [1, 2], [3, null]])
  assert.deepEqual(order(board(lines, 'soloKills', { total: true })), [[3, 1], [2, 2], [1, 3]])
})

test('fewest deaths come first, ties share a place, and reversing keeps the places', () => {
  const lines = [...five(1, { deaths: 4 }), ...five(2, { deaths: 2 }), ...five(3, { deaths: 2 })]
  assert.deepEqual(order(board(lines, 'deaths')), [[2, 1], [3, 1], [1, 3]])
  assert.deepEqual(order(board(lines, 'deaths', { reverse: true })), [[1, 3], [3, 1], [2, 1]])
})

test('minions per minute and damage per gold divide totals, and skip games where Riot left a field out', () => {
  const lines = [
    line(1, 1, true, { totalMinionsKilled: 100, neutralMinionsKilled: 20, timePlayed: 1200, totalDamageDealtToChampions: 10_000, goldEarned: 10_000 }),
    line(1, 2, true, { totalMinionsKilled: 270, neutralMinionsKilled: 30, timePlayed: 2400, totalDamageDealtToChampions: 35_000, goldEarned: 20_000 }),
    line(1, 3, true, { totalMinionsKilled: 50 }),
  ]
  const [minions, damage] = ['minionsPerMinute', 'damagePerGold'].map((field) => stat(field, { style: 'rate' }))
  assert.equal(formatStat(minions, statValue(minions, lines, false)!, false), '7.0')
  assert.equal(formatStat(damage, statValue(damage, lines, true)!, true), '1.50')
  assert.equal(statValue(damage, lines.slice(2), false), null)
})

test('a record is averaged per game, and totals show the best game instead of a sum', () => {
  const lines = [4, 15, 5].map((spree, match) => line(1, match, true, { spree }))
  const spree = stat('spree', { style: 'best' })
  assert.deepEqual([statValue(spree, lines, false), statValue(spree, lines, true)], [8, 15])
})

const noLead = { levelDifferenceAt10: null, xpDifferenceAt10: null, levelDifferenceAt15: null, xpDifferenceAt15: null }

test('a timeline gives solo deaths, the longest time without dying and the gold left', () => {
  const death = (minute: number, killerId: number, assistingParticipantIds?: number[]) => ({ type: 'CHAMPION_KILL', timestamp: minute * 60_000, victimId: 3, killerId, assistingParticipantIds })
  const frames = [
    { timestamp: 600_000, events: [death(5, 7), death(8, 7, [8]), { ...death(9, 7), victimId: 4 }] },
    { timestamp: 1_800_000, events: [death(12, 0)], participantFrames: { 3: { currentGold: 900, level: 18, xp: 20_000 } } },
  ]
  assert.deepEqual(timelineStats({ info: { frames } }, 3, 'MIDDLE'), { ...noLead, soloDeaths: 1, longestWithoutDying: 18, unspentGold: 900 })
  assert.deepEqual(timelineStats({ info: { frames } }, 5, 'UTILITY'), { ...noLead, soloDeaths: 0, longestWithoutDying: 30, unspentGold: null })
})

test('a timeline gives the lead over the lane opponent at 10 and 15 minutes, if the game got that far', () => {
  const frame = (timestamp: number, level: number, xp: number) => ({
    timestamp, events: [], participantFrames: { 2: { currentGold: 0, level, xp }, 7: { currentGold: 0, level: 8, xp: 4000 } },
  })
  const frames = [frame(540_200, 9, 9000), frame(600_230, 7, 3600), frame(660_250, 9, 9000), frame(899_000, 9, 4900)]
  const leads = (participantId: number, position: string | null) => {
    const { levelDifferenceAt10, xpDifferenceAt10, levelDifferenceAt15, xpDifferenceAt15 } = timelineStats({ info: { frames } }, participantId, position)
    return [levelDifferenceAt10, xpDifferenceAt10, levelDifferenceAt15, xpDifferenceAt15]
  }
  assert.deepEqual(leads(2, 'JUNGLE'), [-1, -400, null, null])
  assert.deepEqual(leads(7, 'JUNGLE'), [1, 400, null, null])
  // Riot's numbering doesn't match the position, so the opponent can't be told.
  assert.deepEqual(leads(2, 'TOP'), [null, null, null, null])
  frames.push(frame(900_300, 10, 5100))
  assert.deepEqual(leads(2, 'JUNGLE'), [-1, -400, 2, 1100])
})

test('leads and deficits show their sign, and are averaged even in totals', () => {
  const lines = [line(1, 1, true, { xp: 300, level: 1 }), line(1, 2, true, { xp: -700, level: 0 }), line(1, 3, true, { xp: null, level: 0 })]
  const show = (field: string) => formatStat(stat(field, { style: 'difference' }), statValue(stat(field, { style: 'difference' }), lines, true)!, true)
  assert.deepEqual([show('xp'), show('level')], ['−200', '+0.33'])
  assert.equal(formatStat(stat('level', { style: 'difference' }), -0.001, false), '0.00')
  assert.equal(formatStat(stat('xp', { style: 'difference' }), -3.23, false), '−3')
})

test('LP ranks everyone with a change, whatever their games', () => {
  assert.deepEqual(order(board([], 'lp')), [[3, 1], [1, 2], [2, null]])
})

test('without LP, players are ordered by win rate, those with enough games first', () => {
  const lines = [line(1, 1, true), ...five(2, {}, false), ...five(3, {}).map((one, index) => ({ ...one, win: index < 2 }))]
  const rows = leaderboard([1, 2, 3].map(player), lines, new Map(), STATS, { sort: 'lp', total: false, reverse: false })
  assert.deepEqual(order(rows), [[3, null], [2, null], [1, null]])
  const some = leaderboard([1, 2, 3].map(player), lines, new Map([[1, { change: -5, gained: 0, lost: 5 }]]), STATS, { sort: 'lp', total: false, reverse: false })
  assert.deepEqual(order(some), [[1, 1], [3, null], [2, null]])
})

test('toggled columns differ from their default until toggled back', () => {
  const toggled = toggle(toggle('', 'deaths'), 'goldPerMinute')
  assert.deepEqual([isOn(toggled, 'deaths', true), isOn(toggled, 'goldPerMinute', false), isOn(toggled, 'kda', true), isOn(toggled, 'pentaKills', false)], [false, true, true, false])
  assert.equal(toggle(toggle(toggled, 'deaths'), 'goldPerMinute'), '')
})

test('all columns can be turned on or off at once, leaving unlisted ones alone', () => {
  const columns = [{ field: 'kda', byDefault: true }, { field: 'deaths', byDefault: true }, { field: 'goldPerMinute', byDefault: false }]
  const states = (toggled: string) => columns.map(({ field, byDefault }) => isOn(toggled, field, byDefault))
  const start = toggle(toggle('', 'deaths'), 'lp')
  const all = setAll(start, columns, true)
  const none = setAll(all, columns, false)
  assert.deepEqual(states(all), [true, true, true])
  assert.deepEqual(states(none), [false, false, false])
  assert.deepEqual([isOn(all, 'lp', true), isOn(none, 'lp', true)], [false, false])
})

test('position shares leave out games without a position', () => {
  const at = (position: string, match: number) => ({ ...line(1, match, true), position })
  const shares = positionShares([at('TOP', 1), at('TOP', 2), at('TOP', 3), at('UTILITY', 4), at('', 5)])
  assert.deepEqual(shares.map(({ share }) => share), [75, 0, 0, 0, 25])
})

test('champions can be ordered by games, by win rate with enough games, or by wins over losses', () => {
  const on = (champion: string, results: string) => [...results].map((result, index) => ({ ...line(1, index, result === 'W'), champion }))
  const lines = [...on('Ahri', 'WWLLLL'), ...on('Jinx', 'WWL'), ...on('Lux', 'W'), ...on('Vi', 'WWWWLL')]
  const champions = (by: Parameters<typeof picks>[1]) => picks(lines, by).map((pick) => pick.champion)
  assert.deepEqual(champions('games'), ['Vi', 'Ahri', 'Jinx', 'Lux'])
  assert.deepEqual(champions('record'), ['Vi', 'Jinx', 'Ahri', 'Lux'])
  assert.deepEqual(champions('net'), ['Vi', 'Jinx', 'Lux', 'Ahri'])
})

test('averages skip games where Riot left the field out', () => {
  const lines = [line(1, 1, true, { soloKills: 3 }), line(1, 2, true, { soloKills: null }), line(1, 3, true)]
  assert.equal(board(lines, 'soloKills')[0].values.soloKills, 3)
  assert.equal(board(lines, 'soloKills')[0].values.dodges, null)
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

test('minutes, percentages and rare counts are shown in a readable way', () => {
  const lines = [line(1, 1, true, { dead: 90, kp: 0.456, steals: 1 }), line(1, 2, true, { dead: 30, kp: 0.456, steals: 0 }), line(1, 3, false, { steals: 0 })]
  const show = (one: Stat, total: boolean) => formatStat(one, statValue(one, lines, total)!, total)
  assert.equal(show(stat('dead', { style: 'minutes' }), false), '1.0')
  assert.equal(show(stat('dead', { style: 'minutes' }), true), '2')
  assert.equal(show(stat('kp', { style: 'percent' }), true), '46%')
  assert.equal(show(stat('steals'), false), '0.33')
  assert.equal(show(stat('steals'), true), '1')
  assert.equal(formatStat(stat('pentaKills'), 0.004, false), '0.004')
})

test('a player is placed among those with enough games, and fewest deaths is first', () => {
  const lines = [...five(1, { deaths: 4, soloKills: 1 }), ...five(2, { deaths: 2, soloKills: 3 }), line(3, 1, true, { deaths: 0, soloKills: 9 })]
  const places = standings(player(1), [1, 2, 3].map(player), lines, STATS).map((one) => [one.stat.field, one.place, one.of])
  assert.deepEqual(places, [['soloKills', 2, 2], ['deaths', 2, 2]])
  assert.equal(standings(player(3), [1, 2, 3].map(player), lines, STATS)[1].place, 1)
})

test('a duel goes to the better value, and values that read the same are a tie', () => {
  const show = (value: number) => value.toFixed(1)
  assert.equal(duelRow('x', 2, 1, false, show).winner, 'a')
  assert.equal(duelRow('deaths', 2, 1, true, show).winner, 'b')
  assert.equal(duelRow('x', 1.01, 1.02, false, show).winner, null)
  assert.deepEqual([duelRow('lp', -20, 10, false, show).sizeA, duelRow('lp', -20, 10, false, show).sizeB], [0, 50])
})

test('custom dates are read from the address, and left out for other periods', () => {
  const read = (search: Record<string, string>) => {
    const { period, back, from, to } = readFilters(search)
    return [period, back, from, to]
  }
  assert.deepEqual(read({ period: 'custom', from: '2026-12-01', to: '2026-12-15', back: '3' }), ['custom', 0, '2026-12-01', '2026-12-15'])
  assert.deepEqual(read({ period: 'custom', from: '2026-12-15', to: '2026-12-01' }), ['custom', 0, '2026-12-01', '2026-12-15'])
  for (const from of ['', '2026-02-30', '2026-13-01', 'x']) assert.deepEqual(read({ period: 'custom', from, to: '2026-12-15' }), ['week', 0, null, null])
  assert.deepEqual(read({ period: 'month', from: '2026-12-01', to: '2026-12-15' }), ['month', 0, null, null])

  const custom = readFilters({ period: 'custom', from: '2026-12-01', to: '2026-12-15', queue: '420' })
  assert.equal(filterLink('/', custom, {}), '/?period=custom&from=2026-12-01&to=2026-12-15&queue=420')
  assert.equal(filterLink('/', custom, { period: 'month' }), '/?period=month&queue=420')
})
