import type { Sql } from './db.ts'

const HOUR = 60 * 60 * 1000
const WEEK = 7 * 24 * HOUR

const text = (value: string | null) => (value === null ? 'null' : `'${value.replaceAll("'", "''")}'`)
const tuples = (rows: (string | number)[][]) => rows.map((row) => `  (${row.join(', ')})`).join(',\n')

/**
 * The players and their LP history as SQL. Riot can't provide past LP, so this is the one thing worth backing up.
 * Running it in an SQL editor restores it. Readings that already exist are skipped.
 */
export async function exportLp(sql: Sql): Promise<string> {
  const players = await sql`select game_name, tag_line, kind from lol.players order by id`
  const readings = await sql`
    select game_name, tag_line, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id
    from lol.rank_readings join lol.players p on p.id = player_id order by read_at, player_id, queue_type`
  const parts: string[] = []
  if (players.length) {
    parts.push(`insert into lol.players (game_name, tag_line, kind) values
${tuples(players.map((p) => [text(p.game_name), text(p.tag_line), text(p.kind)]))}
on conflict do nothing;\n`)
  }
  if (readings.length) {
    parts.push(`insert into lol.rank_readings (player_id, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id)
select p.id, r.queue_type, r.tier, r.division, r.lp, r.wins, r.losses, r.read_at::timestamptz, r.last_seen_at::timestamptz, r.match_id
from (values
${tuples(readings.map((r) => [
  ...[r.game_name, r.tag_line, r.queue_type, r.tier, r.division].map(text), r.lp, r.wins, r.losses,
  text(r.read_at.toISOString()), text(r.last_seen_at.toISOString()), r.match_id ? text(r.match_id) : 'null::text',
]))}
) r (game_name, tag_line, queue_type, tier, division, lp, wins, losses, read_at, last_seen_at, match_id)
join lol.players p on lower(p.game_name) = lower(r.game_name) and lower(p.tag_line) = lower(r.tag_line)
on conflict do nothing;\n`)
  }
  return parts.join('\n')
}

export type BackupState = { saved: Date | null; tried: Date | null; error: string | null }

export async function readBackupState(sql: Sql): Promise<BackupState> {
  const rows = await sql`select name, value from lol.settings where name in ('backup_saved', 'backup_tried', 'backup_error')`
  const values = new Map<string, string>(rows.map((row) => [row.name, row.value]))
  const date = (name: string) => (values.has(name) ? new Date(values.get(name)!) : null)
  return { saved: date('backup_saved'), tried: date('backup_tried'), error: values.get('backup_error') || null }
}

/** Saves a copy when the last one is a week old. After a failure it waits an hour, to stay within the free limits. */
export async function backUpLp(sql: Sql, save: (name: string, content: string) => Promise<unknown>, now = new Date()): Promise<boolean> {
  const state = await readBackupState(sql)
  if (state.saved && now.getTime() - state.saved.getTime() < WEEK) return false
  if (state.error && state.tried && now.getTime() - state.tried.getTime() < HOUR) return false
  let problem = ''
  try {
    const content = await exportLp(sql)
    if (!content) return false
    await save(`lp-history/${now.toISOString().slice(0, 10)}.sql`, content)
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error)
  }
  const values = [['backup_tried', now.toISOString()], ['backup_error', problem], ...(problem ? [] : [['backup_saved', now.toISOString()]])]
  for (const [name, value] of values) {
    await sql`insert into lol.settings values (${name}, ${value}) on conflict (name) do update set value = excluded.value`
  }
  return !problem
}

/** Whether a Vercel Blob store is connected to the site. */
export const hasBackupStore = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN)
