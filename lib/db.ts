import postgres from 'postgres'

export type Sql = postgres.Sql

export function connect(connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL): Sql {
  if (!connectionString) throw new Error('Set DATABASE_URL or POSTGRES_URL')
  const url = new URL(connectionString)
  // Supabase's Vercel integration adds parameters that Postgres itself rejects.
  for (const name of [...url.searchParams.keys()]) if (name !== 'sslmode') url.searchParams.delete(name)
  // Supabase's connection pooler does not keep prepared statements.
  return postgres(url.toString(), { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} })
}

let shared: Sql | undefined

/** The connection pool that all requests to one server share. */
export function db(): Sql {
  return (shared ??= connect())
}
