import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { backUpLp, exportLp, readBackupState } from '../lib/backup.ts'
import { connect, type Sql } from '../lib/db.ts'
import { migrate } from '../lib/migrate.ts'

let sql: Sql
before(async () => {
  sql = connect(process.env.TEST_DATABASE_URL)
  await sql`drop schema if exists lol cascade`
  await migrate(sql)
})
after(() => sql.end())

test('a copy restores players and LP, and running it twice changes nothing', async () => {
  assert.equal(await exportLp(sql), '')
  await sql`insert into lol.players (game_name, tag_line, kind) values ('Ann', 'EUNE', 'roster'), (${"O'Bob ąć"}, 'X', 'friend')`
  await sql`
    insert into lol.rank_readings (player_id, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id)
    select id, 'RANKED_SOLO_5x5', 'GOLD', 'II', 40 + n, n, 3, '2026-12-26 10:00:00.123Z'::timestamptz + n * interval '1 hour', '2026-12-27', case n when 1 then 'EUN1_' || id end
    from lol.players, generate_series(1, 2) n`
  const read = () => sql`
    select game_name, tag_line, kind, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id
    from lol.rank_readings join lol.players p on p.id = player_id order by game_name, read_at`.then((rows) => [...rows])
  const original = await read()
  const copy = await exportLp(sql)
  await sql`delete from lol.players`
  assert.equal((await read()).length, 0)
  for (let time = 0; time < 2; time++) {
    await sql.unsafe(copy).simple()
    assert.deepEqual(await read(), original)
  }
})

test('a copy is saved once a week, and a failure is retried after an hour', async () => {
  const saved: string[] = []
  const save = async (name: string) => { saved.push(name) }
  const at = (time: string) => new Date(`${time}Z`)
  assert.equal(await backUpLp(sql, save, at('2026-12-01T12:00')), true)
  assert.equal(await backUpLp(sql, save, at('2026-12-08T11:59')), false)
  assert.equal(await backUpLp(sql, () => Promise.reject(new Error('no access')), at('2026-12-08T12:00')), false)
  assert.equal((await readBackupState(sql)).error, 'no access')
  assert.deepEqual((await readBackupState(sql)).saved, at('2026-12-01T12:00'))
  assert.equal(await backUpLp(sql, save, at('2026-12-08T12:30')), false)
  assert.equal(await backUpLp(sql, save, at('2026-12-08T13:00')), true)
  assert.equal((await readBackupState(sql)).error, null)
  assert.deepEqual(saved, ['lp-history/2026-12-01.sql', 'lp-history/2026-12-08.sql'])
})
