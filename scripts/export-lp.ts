// Prints the LP history as SQL. Paste it into an SQL editor to restore it.
import { exportLp } from '../lib/backup.ts'
import { connect } from '../lib/db.ts'

const sql = connect()
try {
  process.stdout.write(await exportLp(sql))
} finally {
  await sql.end()
}
