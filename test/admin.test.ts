import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addPlayer, addStat, labelFor, readNewFields, readPlayerStatus, readSeasons, removePlayer, saveSeason, saveStat } from '../lib/admin.ts'
import { connect, type Sql } from '../lib/db.ts'
import { readLines, readRange, readStats } from '../lib/games.ts'
import { migrate } from '../lib/migrate.ts'
import { RiotError } from '../lib/riot.ts'
import { saveMatch } from '../lib/update.ts'

let sql: Sql
before(async () => {
  sql = connect(process.env.TEST_DATABASE_URL)
  await sql`drop schema if exists lol cascade`
  await migrate(sql)
})
after(() => sql.end())

const riot = {
  async accountByRiotId(gameName: string, tagLine: string) {
    if (gameName === 'Nobody') throw new RiotError(404, 'x')
    return { puuid: `id-${gameName}`, gameName, tagLine }
  },
  server: async (puuid: string) => (puuid === 'id-Westerner' ? 'euw1' : 'eun1'),
  ranks: async () => [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 40, wins: 5, losses: 5 }],
}
const ended = new Date('2026-12-23T12:00Z')
const match = (id: string, puuids: string[]) => ({
  metadata: { matchId: id },
  info: {
    queueId: 420, gameStartTimestamp: ended.getTime() - 1000, gameEndTimestamp: ended.getTime(), gameDuration: 1, gameVersion: '16',
    participants: puuids.map((puuid) => ({ puuid, teamId: 100, win: true, wardsPlaced: 7, championName: 'Ahri', challenges: { turretPlatesTaken: 3, 'odd"name': 1 } })),
  },
})

test('adding a player records their LP at once, and says what is wrong otherwise', async () => {
  assert.match(await addPlayer(sql, riot, ' Ann#EUNE ', 'friend'), /Added Ann#EUNE, Gold II, 40 LP/)
  assert.equal((await sql`select from lol.rank_readings`).length, 1)
  await assert.rejects(addPlayer(sql, riot, 'ann#eune', 'roster'), /already on the list/)
  await assert.rejects(addPlayer(sql, riot, 'Ann', 'friend'), /full Riot ID/)
  await assert.rejects(addPlayer(sql, riot, 'Nobody#EUNE', 'friend'), /no League player/)
  await assert.rejects(addPlayer(sql, riot, 'Westerner#EUW', 'friend'), /EUW1, not on EUNE/)
  await addPlayer(sql, riot, 'Bob#EUNE', 'roster')
  assert.equal((await readPlayerStatus(sql)).length, 2)
})

test('a stat added from a Riot field also covers past games', async () => {
  const ids = new Map((await readPlayerStatus(sql)).map((player) => [`id-${player.name}`, player.id]))
  await saveMatch(sql, match('EUN1_1', ['id-Ann', 'id-Bob']), ids)
  const fields = await readNewFields(sql)
  assert.deepEqual(fields.filter(({ field }) => /wards|Plates|odd/.test(field)), [{ field: 'turretPlatesTaken', inChallenges: true }, { field: 'wardsPlaced', inChallenges: false }])
  await addStat(sql, 'turretPlatesTaken')
  await assert.rejects(addStat(sql, 'x" float8'), /isn’t in the recent games/)
  const stats = await readStats(sql)
  assert.equal(stats.at(-1)!.label, 'Turret plates taken')
  const range = await readRange(sql, { period: 'week', back: 0 }, new Date('2026-12-26T12:00Z'))
  assert.equal((await readLines(sql, range, { queue: null, games: 'all' }, stats))[0].values.turretPlatesTaken, 3)
  assert.equal(labelFor('kda3Plus'), 'Kda3 plus')
})

test('stats keep how they are worked out, but can be renamed and hidden', async () => {
  await saveStat(sql, { field: 'wins', label: ' Wins ', what: '', style: 'count', low: false, shown: false, section: 'lane' })
  const [wins] = await readStats(sql)
  assert.deepEqual([wins.label, wins.style, wins.shown], ['Wins', 'percent', false])
  await assert.rejects(saveStat(sql, { ...wins, label: ' ' }), /needs a name/)
})

test('removing a player deletes their matches unless someone else played in them', async () => {
  const [bob, ann] = await readPlayerStatus(sql)
  await removePlayer(sql, ann.id)
  assert.equal((await sql`select from lol.matches`).length, 1)
  await removePlayer(sql, bob.id)
  assert.equal((await sql`select from lol.matches`).length, 0)
  assert.equal((await sql`select from lol.rank_readings`).length, 0)
})

test('a season can be added and moved', async () => {
  await saveSeason(sql, '2027', '2027-01-07')
  await saveSeason(sql, '2027', '2027-01-08')
  assert.deepEqual((await readSeasons(sql)).map((season) => ({ ...season }))[0], { name: '2027', day: '2027-01-08' })
  await assert.rejects(saveSeason(sql, '2028', '2027-01-08'), /already starts that day/)
  await assert.rejects(saveSeason(sql, '2028', '8.1.2028'), /Choose the day/)
})
