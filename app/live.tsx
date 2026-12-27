'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { CHECK_EVERY, type Live, type LiveGame, type LivePlayer } from '../lib/live.ts'
import { POSITIONS, rankName } from '../lib/stats.ts'

const list = new Intl.ListFormat('en-GB')

/** Which side a team starts on, shown when friends play against each other. */
const SIDES: Record<number, string> = { 100: 'Blue side', 200: 'Red side' }

function Player({ player }: { player: LivePlayer }) {
  const details = [
    player.position && `Probably ${POSITIONS[player.position]}`,
    player.rank && `${rankName(player.rank.tier, player.rank.division)}, ${player.rank.lp} LP`,
    player.record && `${player.record.won}–${player.record.lost} on ${player.champion} this season`,
  ].filter(Boolean).join(' · ')
  return (
    <div className="live-player">
      <Link href={`/player?player=${player.id}`} prefetch={false}>{player.name}</Link>
      <strong>{player.champion}</strong>
      {details && <small>{details}</small>}
    </div>
  )
}

function Game({ game, now }: { game: LiveGame; now: number }) {
  const minute = game.startedAt === null ? null : Math.max(0, Math.floor((now - game.startedAt) / 60_000))
  const ours = game.teams.filter((team) => team.players.length > 0)
  const against = game.teams.filter((team) => !team.players.length).flatMap((team) => team.others)
  return (
    <section className="panel live-game">
      <h2><span>{game.queue}</span><span>{minute === null ? 'Loading' : `${minute} min`}</span></h2>
      {ours.map((team) => (
        <div key={team.id}>
          {ours.length > 1 && <h3>{SIDES[team.id] ?? `Team ${team.id}`}</h3>}
          {team.players.map((player) => <Player key={player.id} player={player} />)}
          {team.others.length > 0 && <p>With {list.format(team.others)}</p>}
        </div>
      ))}
      {game.hidden.length > 0 && <p>{list.format(game.hidden.map((player) => player.name))} {game.hidden.length > 1 ? 'are' : 'is'} here too, but Riot hides the champion.</p>}
      {against.length > 0 && <p>{ours.length ? 'Against' : 'Champions:'} {list.format(against)}</p>}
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
          : games.length ? 'Live now, checked every minute. Riot doesn’t show scores or gold until the game ends.'
          : missed.length ? null : 'Nobody is in a game right now.'}
        {missed.length > 0 && ` Riot gave no answer for ${list.format(missed)}.`}
      </p>
    </section>
  )
}
