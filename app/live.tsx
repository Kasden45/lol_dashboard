'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { CHECK_EVERY, type Live, type LiveGame, type LiveMember, type LivePlayer, type LiveTeam } from '../lib/live.ts'
import { POSITIONS, rankName } from '../lib/stats.ts'

const list = new Intl.ListFormat('en-GB')

const details = ({ rank, record }: LivePlayer, champion: string | null) => [
  rank && `${rankName(rank.tier, rank.division)}, ${rank.lp} LP`,
  record && `${record.won}–${record.lost} on ${champion ?? 'this champion'}`,
].filter(Boolean).join(' · ')

function Member({ member }: { member?: LiveMember }) {
  if (!member) return <span />
  const { player } = member
  const champion = member.champion ?? 'Unknown'
  // The name is right beside the picture, so screen readers can skip it. A new champion's picture can be missing.
  const icon = member.icon
    ? <img src={member.icon} alt="" width={32} height={32} onError={(event) => { event.currentTarget.style.visibility = 'hidden' }} />
    : <i />
  if (!player) return <span className="champion">{icon}<span>{champion}</span></span>
  return (
    <span className="champion">
      {icon}
      <span className="friend">
        <strong>{champion}</strong>
        <Link href={`/player?player=${player.id}`} prefetch={false}>{player.name}</Link>
        <small>{details(player, member.champion)}</small>
      </span>
    </span>
  )
}

function Game({ game, now }: { game: LiveGame; now: number }) {
  const minute = game.startedAt === null ? null : Math.max(0, Math.floor((now - game.startedAt) / 60_000))
  const friends = (team: LiveTeam) => team.members.filter((member) => member.player).length
  // The side with more friends comes first. In modes without positions, friends come before the others.
  const teams = [...game.teams].sort((a, b) => friends(b) - friends(a)).map((team) => (
    team.members[0]?.position ? team.members : [...team.members].sort((a, b) => Number(Boolean(b.player)) - Number(Boolean(a.player)))
  ))
  const lanes = teams.length === 2 && teams.every((team) => team[0]?.position)
  const rows = Array.from({ length: Math.max(0, ...teams.map((team) => team.length)) }, (_, index) => teams.map((team) => team[index]))
  return (
    <section className="panel live-game">
      <h2><span>{game.queue}</span><span>{minute === null ? 'Loading' : `${minute} min`}</span></h2>
      {game.hidden.length > 0 && <p>{list.format(game.hidden.map((player) => player.name))} {game.hidden.length > 1 ? 'are' : 'is'} here too, but Riot hides the champion.</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {lanes && <th scope="col">Likely position</th>}
              {teams.map((_, index) => <th key={index} scope="col">{teams.length > 2 ? `Team ${index + 1}` : index ? 'Against' : 'Team'}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {lanes && <th scope="row">{POSITIONS[row[0].position!]}</th>}
                {row.map((member, side) => <td key={side}><Member member={member} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Who is in a game right now. Starts from what the server last saved and asks again every minute while the page is visible. */
export function LiveGames({ initial }: { initial: Live | null }) {
  const [live, setLive] = useState(initial)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(initial?.readAt ?? 0)
  const received = useRef<{ live: Live | null; at: number }>({ live: initial, at: 0 })

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let asking = false
    received.current.at = Date.now()
    /** The server's time, worked out from its last answer. */
    const serverNow = () => (received.current.live?.readAt ?? 0) + Date.now() - received.current.at
    const age = () => (received.current.live ? serverNow() - received.current.live.checkedAt : Infinity)

    const ask = async () => {
      clearTimeout(timer)
      if (asking || document.hidden) return
      asking = true
      let next = CHECK_EVERY
      try {
        const response = await fetch('/api/live', { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
        if (!response.ok) throw new Error(String(response.status))
        const answer = (await response.json()) as Live | null
        if (stopped) return
        received.current = { live: answer, at: Date.now() }
        setLive(answer)
        setNow(serverNow())
        setFailed(false)
        // Someone else's page is asking Riot right now, so the answer is moments away.
        if (!answer) next = 5_000
      } catch {
        if (stopped) return
        setFailed(true)
        if (age() > 3 * CHECK_EVERY) setLive(null)
      } finally {
        asking = false
      }
      timer = setTimeout(ask, next)
    }
    const onVisible = () => {
      if (!document.hidden && age() >= CHECK_EVERY) ask()
      else if (!document.hidden) { clearTimeout(timer); timer = setTimeout(ask, CHECK_EVERY - age()) }
    }
    onVisible()
    document.addEventListener('visibilitychange', onVisible)
    const clock = setInterval(() => { if (received.current.live) setNow(serverNow()) }, 5_000)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearInterval(clock)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const games = live?.games ?? []
  const missed = live?.missed ?? []
  return (
    <section className="live" aria-label="Live games">
      {games.length > 0 && <div className="live-games">{games.map((game) => <Game key={game.id} game={game} now={now} />)}</div>}
      <p className="quiet">
        {!live ? (failed ? 'Live games can’t be checked right now.' : 'Checking for live games…')
          : games.length ? 'Live now, checked every minute. Records are from this season. Riot doesn’t give positions, scores or gold during a game, so positions are worked out from champions and spells.'
          : missed.length ? null : 'Nobody is in a game right now.'}
        {missed.length > 0 && ` Riot gave no answer for ${list.format(missed)}.`}
      </p>
    </section>
  )
}
