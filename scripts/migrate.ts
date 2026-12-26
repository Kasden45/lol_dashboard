// Prepares the database: applies migrations, adds the first players and starts the 10-minute timer.
// Runs before every production build on Vercel.
import { connect } from '../lib/db.ts'
import { addRoster, migrate, scheduleUpdates } from '../lib/migrate.ts'

if (process.env.VERCEL && process.env.VERCEL_ENV !== 'production') {
  console.log('Preview build: leaving the database as it is')
} else {
  const sql = connect()
  try {
    const applied = await migrate(sql)
    console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date')
    const added = await addRoster(sql, process.env.ROSTER ?? '')
    if (added) console.log(`Added ${added} players`)
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL
    if (host) {
      if (!(await scheduleUpdates(sql, host))) throw new Error('This database has no pg_cron and pg_net, so nothing would start the updates')
      console.log(`Updates run every 10 minutes at ${host}`)
    }
  } finally {
    await sql.end()
  }
}
