import Link from 'next/link'
import { Fragment } from 'react'
import { requireAccess } from '../../lib/access.ts'
import { db } from '../../lib/db.ts'
import { filterLink, readFilters, type Search } from '../../lib/filters.ts'
import { readLines, readLpChanges, readPlayers, readRange, readRanks, readStats, TIME_ZONE, type LpChange } from '../../lib/games.ts'
import { QUEUES } from '../../lib/riot.ts'
import { formatStat, MIN_GAMES, SECTIONS, standings, teamGames, type Player, type Standing } from '../../lib/stats.ts'
import { championName, FilterBar, Header, NoGames, queueName, Result, signed } from '../parts.tsx'

const RECENT = 20
const BARS = 40

const day = (date: Date) => date.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'short' })
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const rankName = (tier: string, division: string) =>
  `${tier[0]}${tier.slice(1).toLowerCase()}${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tier) ? '' : ` ${division}`}`

/** The running LP total as bars from zero, at most BARS of them. */
function LpHistory({ changes, queue }: { changes: LpChange[]; queue: string }) {
  let total = 0
  const step = Math.ceil(changes.length / BARS)
  const points = changes.map((change) => ({ at: change.readAt, total: (total += change.change) }))
    .filter((_, index) => (index + 1) % step === 0 || index === changes.length - 1)
  const top = Math.max(0, ...points.map((point) => point.total))
  const span = top - Math.min(0, ...points.map((point) => point.total)) || 1
  const gained = changes.filter((change) => change.change > 0).reduce((sum, change) => sum + change.change, 0)
  return (
    <section className="panel lp">
      <div>
        <h2>LP, {queue}</h2>
        <div className="huge">{signed(total)}</div>
        <p>Won {gained} and lost {gained - total}.</p>
      </div>
      {points.length > 1 && (
        <div>
          <div className="bars" role="img" aria-label={`Running LP total in ${queue}, ending at ${signed(total)}`}>
            {points.map((point, index) => (
              <div key={index} data-tip={`${day(point.at)}: ${signed(point.total)} LP`} className={index > points.length / 2 ? 'late' : undefined}>
                <span style={{
                  top: `${((top - Math.max(0, point.total)) / span) * 100}%`,
                  height: `${Math.max(1.5, (Math.abs(point.total) / span) * 100)}%`,
                  background: point.total < 0 ? 'var(--loss)' : 'var(--win)',
                }} />
              </div>
            ))}
            <i style={{ top: `${(top / span) * 100}%` }} />
          </div>
          <div className="ends"><span>{day(points[0].at)}</span><span>Running total, the line marks zero</span><span>{day(points.at(-1)!.at)}</span></div>
        </div>
      )}
    </section>
  )
}

function Strip({ standing, name }: { standing: Standing; name: string }) {
  const { stat, value, place, of, others } = standing
  const values = [value, ...others.map((other) => other.value)]
  const [low, high] = [Math.min(...values), Math.max(...values)]
  const position = (value: number) => {
    const share = high === low ? 50 : ((value - low) / (high - low)) * 100
    return stat.low ? 100 - share : share
  }
  return (
    <div className="strip">
      <strong>{stat.label}</strong>
      <div>
        {others.map((other) => <span key={other.player.id} data-tip={`${other.player.name}: ${formatStat(stat, other.value, false)}`} style={{ left: `${position(other.value)}%` }} />)}
        <span className="own" data-tip={`${name}: ${formatStat(stat, value, false)}`} style={{ left: `${position(value)}%` }} />
      </div>
      <div><strong>{formatStat(stat, value, false)}</strong><small>{ordinal(place)} of {of}</small></div>
    </div>
  )
}

export default async function PlayerPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const filters = readFilters(await searchParams)
  const sql = db()
  const [players, saved, range] = await Promise.all([readPlayers(sql), readStats(sql), readRange(sql, filters)])
  const player = players.find((player) => player.id === filters.player) ?? players[0]
  if (!player) {
    return <><Header path="/player" filters={filters} /><main><h1>No players yet</h1><p>Add the first one in the admin panel.</p></main></>
  }
  const stats = saved.filter((stat) => stat.shown)
  const ladders = QUEUES.filter((queue) => queue.ladder !== null && (filters.queue === null || queue.id === filters.queue))
  const [lines, ranks, ...histories] = await Promise.all([
    readLines(sql, range, filters, stats),
    readRanks(sql, player.id),
    ...ladders.map((queue) => (filters.games === 'all' ? readLpChanges(sql, range, player.id, queue.ladder!) : [])),
  ])
  const mine = lines.filter((line) => line.playerId === player.id)
  const teams = new Map(teamGames(lines).map((game) => [game.key, game]))
  const names = new Map(players.map((one: Player) => [one.id, one.name]))
  const compared = mine.length ? standings(player, players, lines, stats) : []
  const best = compared.filter((standing) => standing.place === 1 && standing.others.some((other) => other.value !== standing.value)).map((standing) => standing.stat.label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase()))
  const rankText = ranks.toSorted((a, b) => ladderOrder(a.ladder) - ladderOrder(b.ladder))
    .map((rank) => `${QUEUES.find((queue) => queue.ladder === rank.ladder)?.name}: ${rankName(rank.tier, rank.division)}, ${rank.lp} LP`)

  return (
    <>
      <Header path="/player" filters={{ ...filters, player: player.id }} />
      <main>
        <nav className="choices" aria-label="Choose a player">
          {players.map((one) => (
            <Link key={one.id} href={filterLink('/player', filters, { player: one.id })} prefetch={false} scroll={false} aria-current={one === player ? 'true' : undefined}>{one.name}</Link>
          ))}
        </nav>
        <div className="heading">
          <div>
            <h1>{player.name}</h1>
            <p>{rankText.length ? rankText.join(' · ') : 'Unranked'}</p>
            <p>
              {mine.length === 1 ? '1 game' : `${mine.length} games`}, {range.name}.{' '}
              {best.length > 0 && `Best in the group for ${new Intl.ListFormat('en-GB').format(best)}.`}
            </p>
          </div>
          <Link className="button" href={filterLink('/duel', filters, { player: player.id, rival: filters.rival === player.id ? null : filters.rival })} prefetch={false}>Compare head-to-head</Link>
        </div>
        <FilterBar path="/player" filters={{ ...filters, player: player.id }} range={range} />
        <div className="histories">
          {histories.map((changes, index) => changes.length > 0 && <LpHistory key={ladders[index].id} changes={changes} queue={ladders[index].name} />)}
        </div>
        {!mine.length ? (
          <NoGames path="/player" filters={{ ...filters, player: player.id }} player={player} />
        ) : (
          <div className="columns">
            <section className="panel" style={{ flex: '1 1 480px' }}>
              <h2>Against the group</h2>
              <p>Averages per game. Each small dot is another player with at least {MIN_GAMES} games, the large one is {player.name}. Further right is better.</p>
              {Object.entries(SECTIONS).map(([section, title]) => {
                const strips = compared.filter((standing) => standing.stat.section === section)
                return strips.length > 0 && (
                  <Fragment key={section}>
                    <h3 className="group">{title}</h3>
                    {strips.map((standing) => <Strip key={standing.stat.field} standing={standing} name={player.name} />)}
                  </Fragment>
                )
              })}
            </section>
            <section className="panel table" style={{ flex: '1.2 1 540px' }}>
              <h2 style={{ padding: '12px 8px 8px' }}>Recent games</h2>
              <div className="scroll">
                <table style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th scope="col" className="left pin">Champion</th>
                      <th scope="col" className="left">Result</th>
                      {['LP', 'K / D / A', 'Solo kills', 'Close dodges', 'Buffs stolen', 'Under 10 HP'].map((label) => <th key={label} scope="col">{label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {mine.slice(0, RECENT).map((line) => {
                      const others = (teams.get(`${line.matchId}-${line.teamId}`)?.lines ?? []).filter((other) => other !== line)
                      const company = others.length === 1 ? ` with ${names.get(others[0].playerId)}` : others.length ? ` with ${others.length} others` : ''
                      return (
                        <tr key={line.matchId}>
                          <th scope="row" className="left pin"><span className="who"><span>{championName(line.champion)}<small>{day(line.endedAt)}, {queueName(line.queueId)}{company}</small></span></span></th>
                          <td className="left"><Result win={line.win} /></td>
                          <td>{line.lp === null ? '–' : signed(line.lp)}</td>
                          <td>{line.values.kills} / {line.values.deaths} / {line.values.assists}</td>
                          {['soloKills', 'dodgeSkillShotsSmallWindow', 'buffsStolen', 'survivedSingleDigitHpCount'].map((field) => <td key={field}>{line.values[field] ?? '–'}</td>)}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {mine.length > RECENT && <p className="note">The latest {RECENT} of {mine.length} games.</p>}
            </section>
          </div>
        )}
      </main>
    </>
  )
}

const ladderOrder = (ladder: string) => QUEUES.findIndex((queue) => queue.ladder === ladder)
