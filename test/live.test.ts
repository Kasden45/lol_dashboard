import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { connect, type Sql } from '../lib/db.ts'
import { checkLive, guessPositions, readLive } from '../lib/live.ts'
import { migrate } from '../lib/migrate.ts'
import { RiotError, type ActiveGame } from '../lib/riot.ts'
import { saveMatch, saveRanks } from '../lib/update.ts'

let sql: Sql
before(async () => {
  sql = connect(process.env.TEST_DATABASE_URL)
  await sql`drop schema if exists lol cascade`
  await migrate(sql)
  await sql`insert into lol.players (game_name, tag_line, puuid) values ('Ann', 'EUNE', 'a'), ('Bob', 'EUNE', 'b'), ('Cid', 'EUNE', 'c'), ('New', 'EUNE', null)`
  const now = Date.now()
  await saveMatch(sql, {
    metadata: { matchId: 'EUN1_1' },
    info: {
      queueId: 420, gameStartTimestamp: now - 2000, gameEndTimestamp: now - 1000, gameDuration: 1, gameVersion: '16',
      participants: [{ puuid: 'a', teamId: 100, win: true, championId: 103, championName: 'Ahri', teamPosition: 'MIDDLE' }],
    },
  }, new Map([['a', 1]]))
  await saveRanks(sql, 1, [{ queueType: 'RANKED_FLEX_SR', tier: 'GOLD', rank: 'II', leaguePoints: 45, wins: 1, losses: 0 }], new Date())
})
beforeEach(async () => { await sql`update lol.live set claimed_at = '-infinity', checked_at = null, games = '[]', missed = '[]'` })
after(() => sql.end())

const member = (puuid: string | null, teamId: number, championId: number, spell2Id = 4) => ({ puuid, teamId, championId, spell1Id: 14, spell2Id })
const flex: ActiveGame = {
  gameId: 7, mapId: 11, gameMode: 'CLASSIC', gameQueueConfigId: 440, gameStartTime: 1_000,
  participants: [member('a', 100, 103), member('b', 100, 64, 11), member('x', 100, 1), member('y', 200, 2)],
}
const names = async () => new Map([[103, 'Ahri'], [64, 'Lee Sin'], [1, 'Annie'], [2, 'Olaf']])
const riot = (games: Record<string, ActiveGame | Error | null>) => {
  const asked: string[] = []
  return { asked, async activeGame(puuid: string) {
    asked.push(puuid)
    const game = games[puuid] ?? null
    if (game instanceof Error) throw game
    return game
  } }
}

test('friends in the same game share one entry with champion, position, rank and record', async () => {
  const live = await checkLive(sql, riot({ a: flex, b: flex }), names)
  assert.equal(live!.games.length, 1)
  const [game] = live!.games
  assert.equal(game.queue, 'Flex')
  assert.equal(game.startedAt, 1_000)
  assert.deepEqual(game.teams, [
    { id: 100, others: ['Annie'], players: [
      { id: 1, name: 'Ann', champion: 'Ahri', position: 'MIDDLE', rank: { tier: 'GOLD', division: 'II', lp: 45 }, record: { won: 1, lost: 0 } },
      { id: 2, name: 'Bob', champion: 'Lee Sin', position: 'JUNGLE', rank: null, record: null },
    ] },
    { id: 200, others: ['Olaf'], players: [] },
  ])
})

test('several games at once are all listed, and a game that is loading has no start', async () => {
  const other = { ...flex, gameId: 8, gameQueueConfigId: 450, mapId: 12, gameStartTime: 0, participants: [member('c', 100, 2)] }
  const live = await checkLive(sql, riot({ a: flex, c: other }), names)
  assert.deepEqual(live!.games.map((game) => [game.queue, game.startedAt]), [['ARAM', null], ['Flex', 1_000]])
})

test('Riot is asked once however many pages are open', async () => {
  const source = riot({})
  await Promise.all([checkLive(sql, source, names), checkLive(sql, source, names)])
  await checkLive(sql, source, names)
  assert.deepEqual(source.asked.sort(), ['a', 'b', 'c'])
})

test('one failed answer does not hide the other games, and names are still found without Riot’s list', async () => {
  const live = await checkLive(sql, riot({ a: flex, c: new RiotError(500, '/') }), async () => { throw new Error('down') })
  assert.deepEqual(live!.missed, ['Cid'])
  assert.deepEqual(live!.games[0].teams[0].players.map((player) => player.champion), ['Ahri', 'Unknown champion'])
})

test('a player who hides their name is listed without a champion', async () => {
  const live = await checkLive(sql, riot({ c: { ...flex, participants: [member(null, 100, 1)] } }), names)
  assert.deepEqual(live!.games[0].hidden, [{ id: 3, name: 'Cid' }])
  assert.deepEqual(live!.games[0].teams[0].players, [])
})

test('an old answer is not shown as live', async () => {
  await checkLive(sql, riot({ a: flex }), names)
  assert.equal((await readLive(sql))!.games.length, 1)
  assert.equal(await readLive(sql, Date.now() + 4 * 60_000), null)
})

test('positions follow Smite, then the champion, then past games, and teammates never share one', () => {
  const past = (position: string, games: number, sameChampion = false) => ({ position, games, sameChampion })
  assert.deepEqual(guessPositions([
    { smite: true, past: [past('TOP', 50)] },
    { smite: false, past: [past('TOP', 30), past('BOTTOM', 3, true)] },
    { smite: false, past: [past('MIDDLE', 9), past('TOP', 8)] },
    { smite: false, past: [past('MIDDLE', 9)] },
    { smite: false, past: [] },
  ]), ['JUNGLE', 'BOTTOM', 'TOP', 'MIDDLE', null])
})
