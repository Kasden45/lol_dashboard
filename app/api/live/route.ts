import { hasAccess } from '../../../lib/access.ts'
import { championNames } from '../../../lib/champions.ts'
import { db } from '../../../lib/db.ts'
import { checkLive } from '../../../lib/live.ts'
import { Riot } from '../../../lib/riot.ts'

export const maxDuration = 60

/** The open main page calls this every minute. While no page is open, Riot is not asked about live games. */
export async function GET() {
  if (!(await hasAccess())) return new Response('Not allowed', { status: 401 })
  const live = await checkLive(db(), new Riot(process.env.RIOT_API_KEY, Date.now() + 10_000), championNames)
  return Response.json(live, { headers: { 'Cache-Control': 'no-store' } })
}
