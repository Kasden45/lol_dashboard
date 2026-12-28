import Link from 'next/link'
import { requireAccess } from '../../lib/access.ts'
import { readIcons } from '../../lib/champions.ts'
import { db } from '../../lib/db.ts'
import { filterLink, readFilters, type Search } from '../../lib/filters.ts'
import { readLines, readPlayers, readRange, readStats } from '../../lib/games.ts'
import {
  canTotal, formatStat, kda, MIN_GAMES, MIN_PICK_GAMES, picks, POSITIONS, positionShares, SECTIONS, statValue, winRate, type Line, type Section, type Stat,
} from '../../lib/stats.ts'
import { ChampionIcon } from '../champion-icon.tsx'
import { championName, FilterBar, Header, NoGames } from '../parts.tsx'

const SHOWN = 30
const FIVE_PICKS = 5

const count = (games: number) => (games === 1 ? '1 game' : `${games} games`)
const percent = (value: number) => `${Math.round(value)}%`

/** Blue where a player does better than their own average, red where worse, stronger the further away. */
function shade(stat: Stat, value: number, usual: number): string | undefined {
  const difference = ((value - usual) / (Math.abs(usual) || 1)) * (stat.low ? -1 : 1)
  if (Math.abs(difference) < 0.05) return undefined
  return `rgba(${difference > 0 ? '143, 212, 255' : '255, 138, 107'}, ${(0.08 + Math.min(1, Math.abs(difference) / 0.5) * 0.34).toFixed(2)})`
}

function PositionRow({ name, lines, stat }: { name: string; lines: Line[]; stat: Stat }) {
  const usual = statValue(stat, lines, false)
  return (
    <tr>
      <th scope="row" className="left pin"><span className="who"><span>{name}<small>{count(lines.length)}</small></span></span></th>
      <td className="sorted">{usual === null ? '–' : formatStat(stat, usual, false)}</td>
      {positionShares(lines).map(({ position, lines: here, share }) => {
        const value = statValue(stat, here, false)
        if (!here.length) return <td key={position} className="empty">–</td>
        return (
          <td key={position} style={{ background: value !== null && usual !== null && here.length >= MIN_GAMES ? shade(stat, value, usual) : undefined }}>
            <div className="share"><span><i style={{ width: `${share}%` }} /></span>{percent(share)}</div>
            <div className="value"><strong>{value === null ? '–' : formatStat(stat, value, false)}</strong><small>{count(here.length)}</small></div>
          </td>
        )
      })}
    </tr>
  )
}

export default async function Champions({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const read = readFilters(await searchParams)
  const sql = db()
  const [players, saved, range, icon] = await Promise.all([readPlayers(sql), readStats(sql), readRange(sql, read), readIcons()])
  const stats = saved.filter((stat) => stat.shown)
  const stat = stats.find((stat) => stat.field === read.sort) ?? stats.find((stat) => stat.field === 'wins') ?? stats[0]
  const chosen = players.find((player) => player.id === read.player)
  const filters = { ...read, player: chosen?.id ?? null }
  // Games as a five have their own section, whichever games the rest of the page shows.
  const all = await readLines(sql, range, { queue: filters.queue, games: 'all' }, stats)
  const lines = all.filter((line) => line.group >= { all: 1, together: 2, five: 5 }[filters.games])
  const fives = all.filter((line) => line.group >= 5)
  const names = new Map(players.map((player) => [player.id, player.name]))
  const active = players.filter((player) => lines.some((line) => line.playerId === player.id))
  const listed = picks(lines.filter((line) => (!chosen || line.playerId === chosen.id) && (!filters.position || line.position === filters.position)), filters.order)
  const [top] = picks(lines, 'games')
  const headline = top
    ? `Most played: ${names.get(top.playerId)} on ${championName(top.champion)}, won ${top.record.won} of ${top.record.games}, ${range.name}`
    : `No champions to show, ${range.name}`
  const extra = stat && stat.field !== 'wins' && stat.field !== 'kda' ? stat : undefined

  const chosenColumn = (field: string) => (stat?.field === field ? 'chosen' : undefined)

  return (
    <>
      <Header path="/champions" filters={filters} />
      <main>
        <h1>{headline}</h1>
        <FilterBar path="/champions" filters={filters} range={range} />
        {!lines.length || !stat ? (
          <NoGames path="/champions" filters={filters} />
        ) : (
          <>
            <section className="panel" id="positions">
              <div className="stat-choice">
                {(Object.keys(SECTIONS) as Section[]).map((section) => {
                  const choices = stats.filter((one) => one.section === section)
                  return choices.length > 0 && (
                    <div key={section} role="group" aria-label={`Stats: ${SECTIONS[section]}`}>
                      <strong>{SECTIONS[section]}</strong>
                      <div>
                        {choices.map((one) => (
                          <Link key={one.field} href={filterLink('/champions', filters, { sort: one.field })} prefetch={false} scroll={false} aria-current={one === stat ? 'true' : undefined}>{one.label}</Link>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
              <h2><mark>{stat.label}</mark> by position</h2>
              <p className="explained">{stat.what}</p>
              <p className="quiet">
                The bar is the share of a player’s games in that position. The number below it is their {canTotal(stat) ? 'average per game' : 'average'} there.
                Blue is better than that player’s own average, red is worse, plain means close to it or fewer than {MIN_GAMES} games.
              </p>
              <div className="scroll">
                <table className="positions">
                  <thead>
                    <tr>
                      <th scope="col" className="left pin">Player</th>
                      <th scope="col">All positions</th>
                      {Object.values(POSITIONS).map((name) => <th key={name} scope="col" className="left">{name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {active.map((player) => <PositionRow key={player.id} name={player.name} stat={stat} lines={lines.filter((line) => line.playerId === player.id)} />)}
                    {active.length > 1 && <PositionRow name="Everyone" stat={stat} lines={lines} />}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <h2>What works as a full five</h2>
              <p>Champions played when five of you were on one team, {range.name}. Won and lost games, with the most wins over losses first.</p>
              {!fives.length ? <p className="none">No games as a full five here. Try a longer period or all queues.</p> : (
                <div className="draft">
                  {Object.entries(POSITIONS).map(([position, name]) => {
                    const best = picks(fives.filter((line) => line.position === position), 'net').slice(0, FIVE_PICKS)
                    return (
                      <div key={position}>
                        <h3>{name}</h3>
                        {best.map((pick) => (
                          <div key={pick.key}>
                            <span className="who"><ChampionIcon src={icon(pick.champion)} /><span>{championName(pick.champion)}<small>{names.get(pick.playerId)}</small></span></span>
                            <span><strong>{pick.record.won}–{pick.record.lost}</strong></span>
                          </div>
                        ))}
                        {!best.length && <p className="quiet">Nobody yet</p>}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="panel table" id="picks">
              <h2 style={{ padding: '12px 8px 8px' }}>Who wins on what</h2>
              <div className="filters inner">
                <div className="choices" role="group" aria-label="Player">
                  {[{ id: null, name: 'Everyone' }, ...active].map((player) => (
                    <Link key={player.id} href={filterLink('/champions', filters, { player: player.id })} prefetch={false} scroll={false} aria-current={filters.player === player.id ? 'true' : undefined}>{player.name}</Link>
                  ))}
                </div>
                <div className="choices" role="group" aria-label="Position">
                  {[[null, 'All positions'] as const, ...Object.entries(POSITIONS)].map(([position, name]) => (
                    <Link key={name} href={filterLink('/champions', filters, { position })} prefetch={false} scroll={false} aria-current={filters.position === position ? 'true' : undefined}>{name}</Link>
                  ))}
                </div>
                <div className="choices" role="group" aria-label="Order">
                  {([['games', 'Most played'], ['record', 'Best win rate']] as const).map(([order, name]) => (
                    <Link key={order} href={filterLink('/champions', filters, { order })} prefetch={false} scroll={false} aria-current={filters.order === order ? 'true' : undefined}>{name}</Link>
                  ))}
                </div>
              </div>
              {!listed.length ? <p className="none">No games for this player and position.</p> : (
                <div className="scroll">
                  <table style={{ minWidth: 520 }}>
                    <thead>
                      <tr>
                        <th scope="col" className="left pin">Champion</th>
                        {['Games', 'Won – lost'].map((label) => <th key={label} scope="col">{label}</th>)}
                        <th scope="col" className={chosenColumn('wins')}>Win rate</th>
                        <th scope="col" className={chosenColumn('kda')}>KDA</th>
                        {extra && <th scope="col" className="chosen">{extra.label}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {listed.slice(0, SHOWN).map((pick) => {
                        const value = extra ? statValue(extra, pick.lines, false) : null
                        return (
                          <tr key={pick.key} className={pick.record.games < MIN_PICK_GAMES ? 'unranked' : undefined}>
                            <th scope="row" className="left pin"><span className="who"><ChampionIcon src={icon(pick.champion)} /><span>{championName(pick.champion)}<small>{names.get(pick.playerId)}</small></span></span></th>
                            <td>{pick.record.games}</td>
                            <td>{pick.record.won} – {pick.record.lost}</td>
                            <td className={chosenColumn('wins')}><strong>{percent(winRate(pick.lines)!)}</strong></td>
                            <td className={chosenColumn('kda')}>{kda(pick.lines)!.toFixed(1)}</td>
                            {extra && <td className="chosen">{value === null ? '–' : formatStat(extra, value, false)}</td>}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="note">
                {listed.length > SHOWN && `The first ${SHOWN} of ${listed.length} picks. `}
                Picks with fewer than {MIN_PICK_GAMES} games are faded{filters.order === 'record' ? ' and listed last' : ''}, because a win rate says little there.
                {stat && <> The highlighted column is the stat chosen above. <Link className="inline" href="#positions">Choose another</Link></>}
              </p>
            </section>
          </>
        )}
      </main>
    </>
  )
}
