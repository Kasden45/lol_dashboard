import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseAddress } from '../lib/db.ts'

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
