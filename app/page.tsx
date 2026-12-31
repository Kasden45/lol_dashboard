import Link from 'next/link'
import { cookies } from 'next/headers'
import { requireAccess } from '../lib/access.ts'
import { COLUMNS_COOKIE, isOn } from '../lib/columns.ts'
import { db } from '../lib/db.ts'
import { filterLink, readFilters, type Search } from '../lib/filters.ts'
import { readLive } from '../lib/live.ts'
import { readLines, readLp, readPlayers, readRange, readStats, TIME_ZONE } from '../lib/games.ts'
import { QUEUES } from '../lib/riot.ts'
import { formatStat, isRiotField, leaderboard, MIN_GAMES, POSITIONS, SECTIONS, type Row, type Section } from '../lib/stats.ts'
import { challengeRule, readWeek } from '../lib/weekly.ts'
import { ColumnPicker } from './columns.tsx'
import { LiveGames } from './live.tsx'
import { FilterBar, Header, NoGames, Result, signed } from './parts.tsx'

function mainRole(row: Row): string | undefined {
  const counts = new Map<string, number>()
  for (const { position } of row.lines) counts.set(position, (counts.get(position) ?? 0) + 1)
  return POSITIONS[[...counts].sort((a, b) => b[1] - a[1])[0]?.[0]]
}

export default async function Leaderboard({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const filters = readFilters(await searchParams)
  const sql = db()
  // Each ranked queue has its own ladder. With all queues shown, LP is from Solo/Duo.
  const lpQueue = QUEUES.find((queue) => queue.id === (filters.queue ?? 420))!
  // LP covers every game in a queue, so it doesn't fit a view of only some of them.
  const showLp = lpQueue.ladder !== null && filters.games === 'all'
  const [range, saved] = await Promise.all([readRange(sql, filters), readStats(sql)])
  const stats = saved.filter((stat) => stat.shown)
  const [players, lines, lp, week, live] = await Promise.all([
    readPlayers(sql),
    readLines(sql, range, filters, stats),
    showLp ? readLp(sql, range, lpQueue.ladder!) : null,
    readWeek(sql, 0),
    readLive(sql),
  ])
  const toggled = (await cookies()).get(COLUMNS_COOKIE)?.value ?? ''
  const columns = stats.filter((stat) => isOn(toggled, stat.field, stat.section === 'main'))
  const lpColumn = showLp && isOn(toggled, 'lp', true)
  const byField = (field: string) => columns.find((stat) => stat.field === field)?.field
  // Until someone's LP has changed, the win rate decides the order.
  const hasLp = lp !== null && players.some((player) => (filters.who === 'everyone' || !player.friend) && lp.byPlayer.has(player.id))
  const sort = byField(filters.sort) ?? (lpColumn && hasLp ? 'lp' : byField('wins') ?? columns[0]?.field ?? (hasLp ? 'lp' : 'wins'))
  const shown = players.filter((player) => filters.who === 'everyone' || !player.friend)
  const rows = leaderboard(shown, lines, lp?.byPlayer ?? new Map(), stats, { ...filters, sort })
  const stat = stats.find((stat) => stat.field === sort)
  const leaders = rows.filter((row) => row.place === 1)
  const names = new Intl.ListFormat('en-GB').format(leaders.map((row) => row.player.name))
  const headline = !leaders.length ? `Nobody to rank yet for ${range.name}`
    : leaders.length > 3 ? `It’s a tie ${range.name}`
    : stat ? `${names} ${leaders.length > 1 ? 'lead' : 'leads'} on ${stat.label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())}, ${range.name}`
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
        <LiveGames initial={live} />
        <h1>{headline}</h1>
        <FilterBar path="/" filters={filters} range={range} />
        {!lines.length && <NoGames path="/" filters={filters} />}
        <div className="columns">
        <section className="panel table board" aria-label="Leaderboard">
          <ColumnPicker toggled={toggled} groups={(Object.keys(SECTIONS) as Section[]).map((section) => ({
            name: SECTIONS[section],
            columns: [
              ...(section === 'main' && showLp ? [{ field: 'lp', label: 'LP', byDefault: true }] : []),
              ...stats.filter((stat) => stat.section === section).map((stat) => ({ field: stat.field, label: stat.label, byDefault: section === 'main' })),
            ],
          })).filter((group) => group.columns.length > 0)} />
          <div className="scroll">
            <table style={{ minWidth: 340 + columns.length * 76 }}>
              <thead>
                <tr>
                  <th scope="col" className="left pin">Player</th>
                  {lpColumn && heading('lp', `LP, ${lpQueue.name}`)}
                  {columns.map((stat) => heading(stat.field, stat.label))}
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
                            <Link href={filterLink('/player', filters, { player: row.player.id })} prefetch={false}>{row.player.name}</Link>
                            <small>{[row.player.friend && 'Friend', row.lines.length > 0 && role, row.lines.length ? games : row.player.friend ? 'no games here' : 'No games here'].filter(Boolean).join(', ')}</small>
                          </span>
                        </div>
                      </th>
                      {lpColumn && (
                        <td className={sort === 'lp' ? 'sorted' : undefined}>
                          {row.lp ? (
                            <>
                              <span className={row.lp.change < 0 ? 'down' : row.lp.change > 0 ? 'up' : undefined}>{signed(row.lp.change)}</span>
                              <small>{signed(row.lp.gained)} / {signed(-row.lp.lost)}</small>
                            </>
                          ) : '–'}
                        </td>
                      )}
                      {columns.map((stat) => {
                        const value = row.values[stat.field]
                        return (
                          <td key={stat.field} className={stat.field === sort ? 'sorted' : undefined}>
                            {value === null ? '–' : formatStat(stat, value, filters.total)}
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
            Select a column to rank by it, and again to turn the order around. Select a name to open that player. Averages rank players with at least {MIN_GAMES} games.{' '}
            {filters.total && 'Records, such as the largest killing spree, show the highest game instead of a total. '}
            {lpColumn && !hasLp && `Nobody has LP changes for ${range.name}, so the win rate decides the order. `}
            {showLp
              ? `LP here is ${lpQueue.name} only, since each queue has its own ladder. ${lp?.since
                ? `It counts from ${lp.since.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })}, because Riot doesn’t provide past LP.`
                : 'Recording hasn’t started yet.'}`
              : lpQueue.ladder ? 'LP is hidden, because it can’t be split by who played together.' : 'Clash has no LP.'}
          </p>
        </section>
        <aside>
          {week.challenge && (
            <section className="panel challenge">
              <h2>{week.challenge.name}</h2>
              <p>{challengeRule(week.challenge, week.stats)} this week, <span className="nowrap">{week.range.dates}</span>.</p>
              {week.racers.slice(0, 3).map((racer) => (
                <div key={racer.player.id}><span>{racer.place}. {racer.player.name}</span><span>{Math.round(racer.score)}</span></div>
              ))}
              {!week.racers.length && <div>Nobody has scored yet</div>}
              <Link href="/challenge" prefetch={false}>See the race</Link>
            </section>
          )}
          <section className="panel titles">
            <h2>This week’s titles</h2>
            <p>{week.range.dates}</p>
            {week.winners.map((winner) => (
              <div key={winner.title}>
                <div><span>{winner.title}</span><span>{winner.player.name}</span></div>
                <p>{[winner.why, winner.tease].filter(Boolean).join('. ')}</p>
              </div>
            ))}
            {!week.winners.length && <p>Nobody has earned one yet. Go play!</p>}
          </section>
        </aside>
        </div>
        <details className="panel">
          <summary>What the stats mean</summary>
          <div className="meanings">
            {stats.map((stat) => (
              <div key={stat.field}>
                <strong>{stat.label}</strong>
                <p>{stat.what}</p>
                {isRiotField(stat.field) && <small>Riot field: {stat.field}</small>}
              </div>
            ))}
          </div>
        </details>
      </main>
    </>
  )
}
