import Link from 'next/link'
import { requireAccess } from '../lib/access.ts'
import { db } from '../lib/db.ts'
import { filterLink, readFilters, type Search } from '../lib/filters.ts'
import { readLines, readLp, readPlayers, readRange, TIME_ZONE } from '../lib/games.ts'
import { QUEUES } from '../lib/riot.ts'
import { leaderboard, MIN_GAMES, STATS, type Row } from '../lib/stats.ts'
import { FilterBar, Header, Result, signed } from './parts.tsx'

const ROLES: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' }

function mainRole(row: Row): string | undefined {
  const counts = new Map<string, number>()
  for (const { position } of row.lines) counts.set(position, (counts.get(position) ?? 0) + 1)
  return ROLES[[...counts].sort((a, b) => b[1] - a[1])[0]?.[0]]
}

export default async function Leaderboard({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const filters = readFilters(await searchParams)
  const sql = db()
  // Each ranked queue has its own ladder. With all queues shown, LP is from Solo/Duo.
  const lpQueue = QUEUES.find((queue) => queue.id === (filters.queue ?? 420))!
  // LP covers every game in a queue, so it doesn't fit a view of only some of them.
  const showLp = lpQueue.ladder !== null && filters.games === 'all'
  const range = await readRange(sql, filters)
  const [players, lines, lp] = await Promise.all([
    readPlayers(sql),
    readLines(sql, range, filters),
    showLp ? readLp(sql, range, lpQueue.ladder!) : null,
  ])
  const sort = filters.sort === 'lp' && !showLp ? 'wins' : filters.sort
  const shown = players.filter((player) => filters.who === 'everyone' || !player.friend)
  const rows = leaderboard(shown, lines, lp?.byPlayer ?? new Map(), { ...filters, sort })
  const stat = STATS.find((stat) => stat.key === sort)
  const leaders = rows.filter((row) => row.place === 1)
  const names = new Intl.ListFormat('en-GB').format(leaders.map((row) => row.player.name))
  const headline = !leaders.length ? `Nobody to rank yet for ${range.name}`
    : leaders.length > 3 ? `It’s a tie ${range.name}`
    : stat ? `${names} ${leaders.length > 1 ? 'lead' : 'leads'} on ${stat.key === 'kda' ? 'KDA' : stat.label.toLowerCase().replace('hp', 'HP')}, ${range.name}`
    : `${names} ${leaders[0].lp!.change >= 0 ? 'gained the most' : 'lost the least'} LP, ${range.name}`

  const heading = (key: string, label: string) => (
    <th key={key} scope="col" aria-sort={key === sort ? ((stat?.low ?? false) === filters.reverse ? 'descending' : 'ascending') : undefined}>
      <Link href={filterLink('/', filters, { sort: key, reverse: key === sort && !filters.reverse })} prefetch={false} scroll={false}>{label}</Link>
    </th>
  )

  return (
    <>
      <Header path="/" filters={filters} />
      <main>
        <h1>{headline}</h1>
        <FilterBar path="/" filters={filters} range={range} />
        <section className="panel table" aria-label="Leaderboard">
          <div className="scroll">
            <table style={{ minWidth: 1180 }}>
              <thead>
                <tr>
                  <th scope="col" className="left pin">Player</th>
                  {showLp && heading('lp', `LP, ${lpQueue.name}`)}
                  {STATS.map((stat) => heading(stat.key, stat.label))}
                  <th scope="col">Last five</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const role = mainRole(row)
                  const games = row.lines.length === 1 ? '1 game' : `${row.lines.length} games`
                  return (
                    <tr key={row.player.id} className={row.place === null ? 'unranked' : undefined}>
                      <th scope="row" className="left pin">
                        <div className="who">
                          <span className="place">{row.place ?? '–'}</span>
                          <span>
                            {row.player.name}
                            <small>{[row.player.friend && 'Friend', row.lines.length > 0 && role, row.lines.length ? games : 'No games here'].filter(Boolean).join(', ')}</small>
                          </span>
                        </div>
                      </th>
                      {showLp && (
                        <td className={sort === 'lp' ? 'sorted' : undefined}>
                          {row.lp ? (
                            <>
                              <span className={row.lp.change < 0 ? 'down' : row.lp.change > 0 ? 'up' : undefined}>{signed(row.lp.change)}</span>
                              <small>{signed(row.lp.gained)} / {signed(-row.lp.lost)}</small>
                            </>
                          ) : '–'}
                        </td>
                      )}
                      {STATS.map((stat) => {
                        const value = row.values[stat.key]
                        return (
                          <td key={stat.key} className={stat.key === sort ? 'sorted' : undefined}>
                            {value === null ? '–' : stat.format(value, filters.total)}
                          </td>
                        )
                      })}
                      <td>
                        <div className="form">
                          {row.lines.slice(0, 5).reverse().map((line) => <Result key={line.matchId} win={line.win} short />)}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="note">
            Select a column to rank by it, and again to turn the order around. Averages rank players with at least {MIN_GAMES} games.{' '}
            {showLp
              ? `LP here is ${lpQueue.name} only, since each queue has its own ladder. ${lp?.since
                ? `It counts from ${lp.since.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })}, because Riot doesn’t provide past LP.`
                : 'Recording hasn’t started yet.'}`
              : lpQueue.ladder ? 'LP is hidden, because it can’t be split by who played together.' : 'Clash has no LP.'}
          </p>
        </section>
        <details className="panel">
          <summary>What the stats mean</summary>
          <div className="meanings">
            {STATS.map((stat) => (
              <div key={stat.key}>
                <strong>{stat.label}</strong>
                <p>{stat.what}</p>
                <small>Riot field: {stat.field}</small>
              </div>
            ))}
          </div>
        </details>
      </main>
    </>
  )
}
