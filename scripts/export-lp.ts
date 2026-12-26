// Prints the LP history as SQL. Riot can't provide past LP, so this is the one thing worth backing up.
// Paste the output into an SQL editor to restore it. Readings that already exist are skipped.
import { connect } from '../lib/db.ts'

const text = (value: string | null) => (value === null ? 'null' : `'${value.replaceAll("'", "''")}'`)
const sql = connect()
try {
  const players = await sql`select game_name, tag_line, kind from lol.players order by id`
  const readings = await sql`
    select game_name, tag_line, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id
    from lol.rank_readings join lol.players p on p.id = player_id order by read_at, player_id, queue_type`
  const tuples = (rows: (string | number)[][]) => rows.map((row) => `  (${row.join(', ')})`).join(',\n')
  if (players.length) {
    console.log(`insert into lol.players (game_name, tag_line, kind) values
${tuples(players.map((p) => [text(p.game_name), text(p.tag_line), text(p.kind)]))}
on conflict do nothing;\n`)
  }
  if (readings.length) {
    console.log(`insert into lol.rank_readings (player_id, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id)
select p.id, r.queue_type, r.tier, r.division, r.lp, r.wins, r.losses, r.read_at::timestamptz, r.last_seen_at::timestamptz, r.match_id
from (values
${tuples(readings.map((r) => [
  ...[r.game_name, r.tag_line, r.queue_type, r.tier, r.division].map(text), r.lp, r.wins, r.losses,
  text(r.read_at.toISOString()), text(r.last_seen_at.toISOString()), r.match_id ? text(r.match_id) : 'null::text',
]))}
) r (game_name, tag_line, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id)
join lol.players p on lower(p.game_name) = lower(r.game_name) and lower(p.tag_line) = lower(r.tag_line)
on conflict do nothing;`)
  }
} finally {
  await sql.end()
}
