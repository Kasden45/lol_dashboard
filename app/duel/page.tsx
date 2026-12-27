import Link from 'next/link'
import { Fragment } from 'react'
import { requireAccess } from '../../lib/access.ts'
import { db } from '../../lib/db.ts'
import { filterLink, readFilters, type Search } from '../../lib/filters.ts'
import { readLines, readLp, readPlayers, readRange, readStats } from '../../lib/games.ts'
import { QUEUES } from '../../lib/riot.ts'
import { duelRow, formatStat, SECTIONS, statValue, tally, teamGames, type Player } from '../../lib/stats.ts'
import { FilterBar, Header, signed } from '../parts.tsx'

export default async function Duel({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const read = readFilters(await searchParams)
  const sql = db()
  const [players, saved, range] = await Promise.all([readPlayers(sql), readStats(sql), readRange(sql, read)])
  const a = players.find((player) => player.id === read.player) ?? players.find((player) => player.id !== read.rival)
  const b = players.find((player) => player.id === read.rival && player !== a) ?? players.find((player) => player !== a)
  if (!a || !b) {
    return <><Header path="/duel" filters={read} /><main><h1>Two players are needed</h1><p>Add more in the admin panel.</p></main></>
  }
  const filters = { ...read, player: a.id, rival: b.id }
  const stats = saved.filter((stat) => stat.shown)
  const lpQueue = QUEUES.find((queue) => queue.id === (filters.queue ?? 420))!
  const [lines, lp] = await Promise.all([
    readLines(sql, range, filters, stats),
    lpQueue.ladder && filters.games === 'all' ? readLp(sql, range, lpQueue.ladder) : null,
  ])
  const [linesA, linesB] = [a, b].map((player) => lines.filter((line) => line.playerId === player.id))
  const [lpA, lpB] = [a, b].map((player) => lp?.byPlayer.get(player.id)?.change)
  const groups = !linesA.length || !linesB.length ? [] : Object.entries(SECTIONS).map(([section, title]) => ({ title, rows: [
    ...(section === 'main' && lpA !== undefined && lpB !== undefined ? [duelRow(`LP, ${lpQueue.name}`, lpA, lpB, false, signed)] : []),
    ...stats.filter((stat) => stat.section === section).flatMap((stat) => {
      const [valueA, valueB] = [statValue(stat, linesA, false), statValue(stat, linesB, false)]
      return valueA === null || valueB === null ? [] : [duelRow(stat.label, valueA, valueB, stat.low, (value) => formatStat(stat, value, false))]
    }),
  ] })).filter((group) => group.rows.length > 0)
  const rows = groups.flatMap((group) => group.rows)
  const [winsA, winsB] = (['a', 'b'] as const).map((side) => rows.filter((row) => row.winner === side).length)
  const together = tally(teamGames(lines).filter((game) => [a, b].every((player) => game.lines.some((line) => line.playerId === player.id))))
  const verdict = !rows.length ? 'Not enough games to compare'
    : winsA === winsB ? `${a.name} and ${b.name} are level`
    : winsA > winsB ? `${a.name} beats ${b.name}, ${winsA} to ${winsB}` : `${b.name} beats ${a.name}, ${winsB} to ${winsA}`

  const side = (title: string, className: string, chosen: Player, other: Player, field: 'player' | 'rival') => (
    <section className="panel side">
      <h2 className={className}>{title}</h2>
      <div className="choices">
        {players.map((player) => player === other
          ? <span key={player.id}>{player.name}</span>
          : <Link key={player.id} href={filterLink('/duel', filters, { [field]: player.id })} prefetch={false} scroll={false} aria-current={player === chosen ? 'true' : undefined}>{player.name}</Link>)}
      </div>
    </section>
  )

  return (
    <>
      <Header path="/duel" filters={filters} />
      <main>
        <h1>{verdict}</h1>
        <FilterBar path="/duel" filters={filters} range={range} />
        <div className="sides">
          {side('Blue side', 'blue', a, b, 'player')}
          {side('Red side', 'red', b, a, 'rival')}
        </div>
        {!rows.length ? (
          <p className="panel">One of these players has no games for these filters. Try a longer period or all queues.</p>
        ) : (
          <section className="panel duel">
            <div className="score">
              <div>{a.name}<span className="huge blue">{winsA}</span></div>
              <div>{b.name}<span className="huge red">{winsB}</span></div>
            </div>
            {groups.map((group) => (
              <Fragment key={group.title}>
                <h3 className="group">{group.title}</h3>
                {group.rows.map((row) => (
                  <div key={row.label} className="round">
                    <span className={row.winner === 'b' ? 'behind' : undefined}>{row.a}</span>
                    <strong>{row.label}</strong>
                    <span className={row.winner === 'a' ? 'behind' : undefined}>{row.b}</span>
                    <div aria-hidden="true">
                      <div><i style={{ width: `${row.sizeA}%`, opacity: row.winner === 'b' ? 0.45 : 1 }} /></div>
                      <div><i style={{ width: `${row.sizeB}%`, opacity: row.winner === 'a' ? 0.45 : 1 }} /></div>
                    </div>
                  </div>
                ))}
              </Fragment>
            ))}
            <p className="note">
              {linesA.length} and {linesB.length} games, {range.name}. Averages per game, and the better value wins a point. LP is the total change.{' '}
              {together.games ? `On the same team they won ${together.won} and lost ${together.lost}.` : 'They have no games on the same team here.'}
            </p>
          </section>
        )}
      </main>
    </>
  )
}
