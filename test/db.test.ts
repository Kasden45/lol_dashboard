import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect as open, createServer, type AddressInfo, type Socket } from 'node:net'
import { test } from 'node:test'
import { connect, parseAddress } from '../lib/db.ts'

const address = (password: string) => `postgresql://postgres.ref:${password}@aws-0-eu.pooler.supabase.com:6543/postgres`

test('passwords with symbols work, whether or not they were encoded', () => {
  for (const password of ['plain123', '#a/b?c@d:e', '/x', '12#4', '50%off', 'a%zz', '[x', '&*$!']) {
    for (const written of [password, encodeURIComponent(password)]) {
      const url = parseAddress(address(written))
      assert.equal(url.hostname, 'aws-0-eu.pooler.supabase.com')
      assert.equal(url.port, '6543')
      assert.equal(decodeURIComponent(url.password), password)
    }
  }
})

test('a partly encoded password keeps its codes', () => {
  assert.equal(decodeURIComponent(parseAddress(address('a%23b^c:d')).password), 'a#b^c:d')
})

test('only sslmode is kept from the parameters', () => {
  assert.equal(parseAddress(address('x') + '?sslmode=require&supa=base-pooler.x').search, '?sslmode=require')
})

test('errors explain the problem without showing the address', () => {
  assert.throws(() => parseAddress(address('[YOUR-PASSWORD]')), /square brackets/)
  for (const bad of ['secret', 'https://secret:secret@host', 'postgresql://postgres.ref:secret', address('secret').replace('6543', '65x')]) {
    assert.throws(() => parseAddress(bad), (error: Error) => /DATABASE_URL/.test(error.message) && !/secret/.test(String(error.stack).split('\n')[0]))
  }
})

/** Calls back with the type of every Postgres message in a stream. The client's first message has no type. */
function readMessages(socket: Socket, fromClient: boolean, seen: (type: string) => void) {
  let rest: Buffer = Buffer.alloc(0)
  let typed = !fromClient
  socket.on('data', (chunk) => {
    rest = Buffer.concat([rest, chunk])
    for (;;) {
      const start = typed ? 1 : 0
      if (rest.length < start + 4) return
      const end = start + rest.readUInt32BE(start)
      if (rest.length < end) return
      if (typed) seen(String.fromCharCode(rest[0]))
      typed = true
      rest = rest.subarray(end)
    }
  })
}

test('a connection never gets a second query before the first is answered, since Supabase\u2019s pooler would lose it', async () => {
  const real = parseAddress(process.env.TEST_DATABASE_URL!)
  let most = 0
  const proxy = createServer((client) => {
    const server = open(Number(real.port || 5432), real.hostname)
    let waiting = 0
    readMessages(client, true, (type) => { if (type === 'S' || type === 'Q') most = Math.max(most, ++waiting) })
    readMessages(server, false, (type) => { if (type === 'Z') waiting = Math.max(0, waiting - 1) })
    client.pipe(server).pipe(client)
    client.on('error', () => server.destroy())
    server.on('error', () => client.destroy())
  }).listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const url = new URL(real)
  url.host = `127.0.0.1:${(proxy.address() as AddressInfo).port}`
  const sql = connect(url.toString())
  try {
    const rows = await Promise.all(Array.from({ length: 20 }, (_, n) => sql`select ${n}::int as n`))
    assert.deepEqual(rows.map(([row]) => row.n), Array.from({ length: 20 }, (_, n) => n))
    assert.equal(most, 1)
  } finally {
    await sql.end()
    proxy.close()
  }
})
