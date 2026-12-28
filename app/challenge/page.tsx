import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAccess } from '../../lib/access.ts'
import { db } from '../../lib/db.ts'
import { formatDates } from '../../lib/games.ts'
import { challengeRule, readChallenge, readIdeas, readPastWinners, readVotes, readWeek, votingIsOn, weekStart } from '../../lib/weekly.ts'
import { Header } from '../parts.tsx'

async function vote(form: FormData) {
  'use server'
  await requireAccess()
  const sql = db()
  const [player, idea] = [Number(form.get('player')), Number(form.get('idea'))]
  if (Number.isInteger(player) && Number.isInteger(idea) && (await votingIsOn(sql))) {
    await sql`
      insert into lol.votes (week, player_id, idea_id)
      select ${await weekStart(sql, 1)}::text::date, p.id, i.id from lol.players p, lol.challenge_ideas i where p.id = ${player} and i.id = ${idea}
      on conflict (week, player_id) do update set idea_id = excluded.idea_id`
  }
  revalidatePath('/challenge')
  redirect('/challenge?voted=1#next')
}

/** The days of the week that starts on this Monday. Noon to noon, so the clocks changing can't move it to another day. */
const weekDates = (monday: string) => {
  const from = new Date(`${monday}T12:00Z`)
  return formatDates(from, new Date(from.getTime() + 6 * 24 * 60 * 60_000))
}

export default async function ChallengePage({ searchParams }: { searchParams: Promise<{ voted?: string }> }) {
  await requireAccess()
  const { voted } = await searchParams
  const sql = db()
  const nextWeek = await weekStart(sql, 1)
  const [week, next, ideas, votes, voting, past] = await Promise.all([
    readWeek(sql, 0), readChallenge(sql, nextWeek), readIdeas(sql), readVotes(sql, nextWeek), votingIsOn(sql), readPastWinners(sql),
  ])
  const goal = Math.max(1, ...week.racers.map((racer) => racer.score))
  const pastWeeks = [...new Set(past.map((winner) => winner.week))]

  return (
    <>
      <Header path="/challenge" />
      <main>
        <div>
          <h1>{week.challenge?.name ?? 'No challenge this week yet'}</h1>
          {week.challenge && <p>{challengeRule(week.challenge, week.stats)}. This week is {week.range.dates}, and ends on Sunday at midnight.</p>}
        </div>
        <div className="columns">
          <section className="panel race" style={{ flex: '1.6 1 520px' }}>
            <h2>The race</h2>
            {week.racers.map((racer) => (
              <div key={racer.player.id} className={racer.place === 1 ? 'first' : undefined}>
                <div><span>{racer.place}. {racer.player.name}</span><span>{Math.round(racer.score)}</span></div>
                <div className="track" aria-hidden="true">
                  <div style={{ width: `${(racer.score / goal) * 100}%` }} />
                  {[25, 50, 75].map((mark) => <span key={mark} style={{ left: `${mark}%` }} />)}
                </div>
              </div>
            ))}
            {!week.racers.length && <p>Nobody has scored yet this week.</p>}
          </section>
          <div style={{ flex: '1 1 320px' }}>
            <section className="panel vote" id="next">
              <h2>Next week</h2>
              <p>{weekDates(nextWeek)}</p>
              {next ? (
                <p><strong>{next.name}</strong><small>{challengeRule(next, week.stats)}. Picked by the admin.</small></p>
              ) : !voting ? (
                <p>The admin picks the next challenge.</p>
              ) : (
                <form action={vote} className="vote">
                  {voted && <p role="status" className="saved">Your vote is in. You can change it until Sunday.</p>}
                  <label>Who are you?
                    <select name="player" required defaultValue="">
                      <option value="" disabled>Choose your name</option>
                      {week.players.map((player) => <option key={player.id} value={player.id}>{player.name}{votes.some((vote) => vote.playerId === player.id) ? ' (voted)' : ''}</option>)}
                    </select>
                  </label>
                  {ideas.map((idea) => {
                    const count = votes.filter((vote) => vote.ideaId === idea.id).length
                    return (
                      <label key={idea.id} className="idea">
                        <input type="radio" name="idea" value={idea.id} required />
                        <span>{idea.name}<small>{challengeRule(idea, week.stats)}</small></span>
                        <span>{count === 1 ? '1 vote' : `${count} votes`}</span>
                      </label>
                    )
                  })}
                  <button type="submit">Vote</button>
                </form>
              )}
            </section>
            <section className="panel titles">
              <h2>Past winners</h2>
              {pastWeeks.map((week, index) => (
                <details key={week} open={index === 0}>
                  <summary>{weekDates(week)}</summary>
                  <div className="titles">
                    {past.filter((winner) => winner.week === week).map((winner, index) => (
                      <div key={index}>
                        <div><span>{winner.title}{winner.isChallenge && ' (challenge)'}</span><span>{winner.name}</span></div>
                        <p>{winner.why}</p>
                      </div>
                    ))}
                  </div>
                </details>
              ))}
              {!pastWeeks.length && <p>The first winners appear when this week ends.</p>}
            </section>
          </div>
        </div>
      </main>
    </>
  )
}
