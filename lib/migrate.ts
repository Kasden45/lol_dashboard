import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Sql } from './db.ts'

/** Applies the files in db/migrations that this database has not seen yet, all or nothing. */
export async function migrate(sql: Sql, directory = path.join(process.cwd(), 'db/migrations')): Promise<string[]> {
  const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(2026)`
    await tx`create schema if not exists lol`
    await tx`create table if not exists lol.migrations (name text primary key, applied_at timestamptz not null default now())`
    const applied = new Set((await tx`select name from lol.migrations`).map((row) => row.name))
    const added = files.filter((file) => !applied.has(file))
    for (const file of added) {
      await tx.unsafe(await readFile(path.join(directory, file), 'utf8'))
      await tx`insert into lol.migrations (name) values (${file})`
    }
    return added
  }) as Promise<string[]>
}

/** Adds the first players to an empty database, from a list such as "Name#EUNE, Other#TAG". */
export async function addRoster(sql: Sql, roster: string): Promise<number> {
  const [{ exists }] = await sql`select exists (select from lol.players)`
  if (exists) return 0
  const players = roster.split(',').map((riotId) => riotId.trim()).filter(Boolean).map((riotId) => {
    const [game_name, tag_line, ...rest] = riotId.split('#').map((part) => part.trim())
    if (!game_name || !tag_line || rest.length) throw new Error(`"${riotId}" in ROSTER is not a Riot ID such as Name#EUNE`)
    return { game_name, tag_line, kind: 'roster' }
  })
  if (players.length) await sql`insert into lol.players ${sql(players)}`
  return players.length
}

/** Has Supabase call the site's update address every 10 minutes. Returns false where the database has no timer. */
export async function scheduleUpdates(sql: Sql, siteHost: string): Promise<boolean> {
  if (!/^[a-z0-9.-]+$/i.test(siteHost)) throw new Error(`Unexpected site address: ${siteHost}`)
  const available = await sql`select name from pg_available_extensions where name in ('pg_cron', 'pg_net')`
  if (available.length < 2) return false
  await sql`create extension if not exists pg_cron`
  await sql`create extension if not exists pg_net`
  const call = `select net.http_post(
    url := 'https://${siteHost}/api/update',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select value from lol.secrets where name = 'update')),
    timeout_milliseconds := 30000)`
  await sql`select cron.schedule('lol-update', '*/10 * * * *', ${call})`
  await sql`select cron.schedule('lol-tidy-timer-log', '0 4 * * *', 'delete from cron.job_run_details where end_time < now() - interval ''7 days''')`
  return true
}
