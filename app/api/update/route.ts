import { put } from '@vercel/blob'
import { after } from 'next/server'
import { backUpLp, hasBackupStore } from '../../../lib/backup.ts'
import { db } from '../../../lib/db.ts'
import { Riot } from '../../../lib/riot.ts'
import { update } from '../../../lib/update.ts'

export const maxDuration = 300

/** Starts an update. The database timer calls this every 10 minutes and doesn't wait for the result. */
export async function POST(request: Request) {
  const deadline = Date.now() + 270_000
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  const [allowed] = await db()`select from lol.secrets where name = 'update' and value = ${token}`
  if (!allowed) return new Response('Not allowed', { status: 401 })
  after(async () => {
    const summary = await update(db(), new Riot(process.env.RIOT_API_KEY, deadline))
    console.log('Update:', JSON.stringify(summary ?? 'another update is still running'))
    if (summary && hasBackupStore()) {
      await backUpLp(db(), (name, content) => put(name, content, { access: 'private', allowOverwrite: true, contentType: 'text/plain; charset=utf-8' }))
    }
  })
  return Response.json({ started: true }, { status: 202 })
}
