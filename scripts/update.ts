// Runs one update from the command line. With --all it keeps going until every waiting match is saved.
import { connect } from '../lib/db.ts'
import { Riot } from '../lib/riot.ts'
import { update } from '../lib/update.ts'

const all = process.argv.includes('--all')
const sql = connect()
// One client for all rounds, so that they share the request limits.
const deadline = Date.now() + (all ? 3 * 60 * 60_000 : 4.5 * 60_000)
try {
  console.log(await update(sql, new Riot(process.env.RIOT_API_KEY, deadline)) ?? 'Another update is still running')
} finally {
  await sql.end()
}
