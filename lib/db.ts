import postgres from 'postgres'

export type Sql = postgres.Sql

/**
 * Reads a Postgres address, also when its password has symbols that should have been encoded.
 * Errors never include the address, because build logs would then show the password.
 */
export function parseAddress(address: string): URL {
  // The password ends at the last @, whatever symbols it contains.
  const parts = address.trim().match(/^(postgres(?:ql)?:\/\/[^:@/?#]+):(.*)@([^@]+)$/s)
  if (!parts) throw new Error('DATABASE_URL should look like postgresql://user:password@host:6543/postgres')
  const [, start, password, end] = parts
  if (/^\[.*\]$/.test(password)) throw new Error('DATABASE_URL has square brackets where the database password goes. Replace them and the text inside')
  // A password whose every % starts a code such as %23 was encoded, perhaps only in part. Otherwise % is a symbol like any other.
  const wasEncoded = !/%(?![0-9a-f]{2})/i.test(password)
  const encoded = wasEncoded ? password.replace(/[^%]+/g, encodeURIComponent) : encodeURIComponent(password)
  const fixed = `${start}:${encoded}@${end}`
  if (!URL.canParse(fixed)) throw new Error('DATABASE_URL has an invalid host or port after the password')
  const url = new URL(fixed)
  // Supabase's Vercel integration adds parameters that Postgres itself rejects.
  for (const name of [...url.searchParams.keys()]) if (name !== 'sslmode') url.searchParams.delete(name)
  return url
}

export function connect(connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL, options: { query_timeout?: number } = {}): Sql {
  if (!connectionString) throw new Error('Set DATABASE_URL or POSTGRES_URL')
  // Supabase's connection pooler does not keep prepared statements. When a connection gets a second query before
  // the first is answered, the pooler can lose the answers and the page hangs, so max_pipeline must stay 1.
  return postgres(parseAddress(connectionString).toString(), {
    prepare: false, max_pipeline: 1, max: 5, idle_timeout: 20, onnotice: () => {}, ...options,
  })
}

let shared: Sql | undefined

/** The connection pool that all requests to one server share. */
export function db(): Sql {
  // A page should show an error rather than wait for an answer that never comes.
  return (shared ??= connect(undefined, { query_timeout: 30 }))
}
