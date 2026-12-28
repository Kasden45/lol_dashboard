import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { connect, type Sql } from '../lib/db.ts'
import { checkLive, readLive } from '../lib/live.ts'
import { migrate } from '../lib/migrate.ts'
import { assignPositions, type Counts } from '../lib/positions.ts'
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
  participants: [
    member('b', 100, 64, 11), member('a', 100, 103), member('x', 100, 412, 14), member('y', 100, 222, 7), member('z', 100, 54, 12),
    member('v', 200, 2, 12),
  ],
}
const icon = (name: string) => `https://icons/${name}.png`
const names = async () => new Map(([[103, 'Ahri'], [64, 'Lee Sin'], [412, 'Thresh'], [222, 'Jinx'], [54, 'Malphite'], [2, 'Olaf']] as const).map(([id, name]) => [id as number, { name, icon: icon(name) }]))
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
  const other = (champion: string, position: string | null) => ({ champion, icon: icon(champion), position, player: null })
  assert.deepEqual(game.teams, [
    { id: 100, members: [
      other('Malphite', 'TOP'),
      { champion: 'Lee Sin', icon: icon('Lee Sin'), position: 'JUNGLE', player: { id: 2, name: 'Bob', rank: null, record: null } },
      { champion: 'Ahri', icon: icon('Ahri'), position: 'MIDDLE', player: { id: 1, name: 'Ann', rank: { tier: 'GOLD', division: 'II', lp: 45 }, record: { won: 1, lost: 0 } } },
      other('Jinx', 'BOTTOM'),
      other('Thresh', 'UTILITY'),
    ] },
    // A team that isn't complete gets no positions.
    { id: 200, members: [other('Olaf', null)] },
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
  assert.deepEqual(live!.games[0].teams[0].members.map((member) => member.champion), [null, null, 'Ahri', null, null])
  assert.equal(live!.games[0].teams[0].members[2].icon, null)
})

test('a player who hides their name is listed without a champion', async () => {
  const live = await checkLive(sql, riot({ c: { ...flex, participants: [member(null, 100, 1)] } }), names)
  assert.deepEqual(live!.games[0].hidden, [{ id: 3, name: 'Cid' }])
  assert.deepEqual(live!.games[0].teams[0].members.map((one) => one.player), [null])
})

test('an old answer is not shown as live', async () => {
  await checkLive(sql, riot({ a: flex }), names)
  assert.equal((await readLive(sql))!.games.length, 1)
  assert.equal(await readLive(sql, Date.now() + 4 * 60_000), null)
})

test('positions follow the champion, the spells and what a friend usually plays, each used once', () => {
  const pick = (champion: Counts, second: number, own?: Counts) => ({ champion, spells: [4, second], ...(own && { own: { champion: {}, all: own } }) })
  const flexible = { TOP: 20, MIDDLE: 20 }
  assert.deepEqual(assignPositions([
    pick({ UTILITY: 40 }, 14), pick(flexible, 12, { MIDDLE: 50 }), pick({ JUNGLE: 9, TOP: 30 }, 11), pick(flexible, 12), pick({ BOTTOM: 40, UTILITY: 10 }, 7),
  ]), ['UTILITY', 'MIDDLE', 'JUNGLE', 'TOP', 'BOTTOM'])
  // Nothing known about the champions still gives everyone a place.
  assert.equal(new Set(assignPositions(Array.from({ length: 5 }, () => pick({}, 4)))).size, 5)
})

test('a saved match counts where all its champions were played, once', async () => {
  const [before] = await sql`select coalesce(sum(games), 0)::int as games from lol.champion_positions where champion_id = 9999`
  const now = Date.now()
  const match = {
    metadata: { matchId: 'EUN1_2' },
    info: {
      queueId: 420, gameStartTimestamp: now - 2000, gameEndTimestamp: now - 1000, gameDuration: 1, gameVersion: '16',
      participants: [
        { puuid: 'a', teamId: 100, win: true, championId: 103, championName: 'Ahri', teamPosition: 'MIDDLE' },
        { puuid: 'stranger', teamId: 200, win: false, championId: 9999, championName: 'Newest', teamPosition: 'TOP' },
      ],
    },
  }
  for (let i = 0; i < 2; i++) await saveMatch(sql, match, new Map([['a', 1]]))
  assert.equal(before.games, 0)
  assert.deepEqual([...await sql`select position, games from lol.champion_positions where champion_id = 9999`], [{ position: 'TOP', games: 1 }])
})
