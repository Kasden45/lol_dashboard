import { requireAccess } from '../../lib/access.ts'
import { readIcons } from '../../lib/champions.ts'
import { db } from '../../lib/db.ts'
import { readFilters, type Search } from '../../lib/filters.ts'
import { readLines, readPlayers, readRange, TIME_ZONE } from '../../lib/games.ts'
import { kda, sum, tally, teamGames, winRate, type Player, type TeamGame } from '../../lib/stats.ts'
import { ChampionIcon } from '../champion-icon.tsx'
import { championName, FilterBar, Header, NoGames, queueName, Result, signed } from '../parts.tsx'

const SHOWN = 30
const SIZES = [[5, 'Five of you'], [4, 'Four of you'], [3, 'Three of you'], [2, 'Duo']] as const

const percent = (value: number | null) => (value === null ? '–' : `${Math.round(value)}%`)
const decimal = (value: number | null) => (value === null ? '–' : value.toFixed(1))

/** Blue above half, red below, stronger the further away. Too few games stay plain. */
function shade(rate: number, games: number): string {
  if (games < 3) return '#1c4a51'
  const strength = 0.08 + Math.min(1, Math.abs(rate - 50) / 30) * 0.42
  return `rgba(${rate >= 50 ? '143, 212, 255' : '255, 138, 107'}, ${strength.toFixed(2)})`
}

function Game({ game, players, icon, open }: { game: TeamGame; players: Map<number, Player>; icon: (champion: string) => string | null; open: boolean }) {
  const lines = game.lines.toSorted((a, b) => kda([b])! - kda([a])!)
  const friends = lines.filter((line) => players.get(line.playerId)!.friend).map((line) => players.get(line.playerId)!.name)
  const who = lines.length < 5 ? lines.map((line) => players.get(line.playerId)!.name).join(', ')
    : friends.length ? `Five, with ${friends.join(', ')}` : 'Full roster'
  return (
    <details className="game" open={open}>
      <summary>
        <Result win={game.win} />
        <span>{who}<small>{queueName(game.queueId)}</small></span>
        <time dateTime={game.endedAt.toISOString()}>{game.endedAt.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'short' })}</time>
      </summary>
      <div className="scroll">
        <table style={{ minWidth: 500 }}>
          <thead>
            <tr>
              <th scope="col" className="left">Player</th>
              {['K / D / A', 'LP', 'Solo kills', 'Close dodges', 'Buffs stolen', 'Under 10 HP'].map((label) => <th key={label} scope="col">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.playerId}>
                <th scope="row" className="left"><span className="who"><ChampionIcon src={icon(line.champion)} /><span>{players.get(line.playerId)!.name}<small>{championName(line.champion)}</small></span></span></th>
                <td>{line.values.kills} / {line.values.deaths} / {line.values.assists}</td>
                <td>{line.lp === null ? '–' : signed(line.lp)}</td>
                {['soloKills', 'dodgeSkillShotsSmallWindow', 'buffsStolen', 'survivedSingleDigitHpCount'].map((field) => <td key={field}>{line.values[field] ?? '–'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export default async function Together({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess()
  const filters = readFilters(await searchParams)
  const sql = db()
  const range = await readRange(sql, filters)
  const [players, all, icon] = await Promise.all([readPlayers(sql), readLines(sql, range, { queue: filters.queue, games: 'all' }), readIcons()])
  const byId = new Map(players.map((player) => [player.id, player]))
  const isTogether = (group: number) => group >= (filters.games === 'five' ? 5 : 2)
  const games = teamGames(all).filter((game) => isTogether(game.lines.length))
  const fives = tally(games.filter((game) => game.lines.length === 5))
  const total = tally(games)
  const sizes = SIZES.map(([size, label]) => ({ size, label, ...tally(games.filter((game) => game.lines.length === size)) }))
    .filter((size) => size.games || (size.size !== 4 && filters.games !== 'five'))
  const active = players.filter((player) => games.some((game) => game.lines.some((line) => line.playerId === player.id)))
  const headline = fives.games ? `As a five you won ${fives.won} of ${fives.games}, ${range.name}`
    : total.games ? `Together you won ${total.won} of ${total.games}, ${range.name}`
    : `No games together ${range.name}`

  return (
    <>
      <Header path="/together" filters={filters} />
      <main>
        <h1>{headline}</h1>
        <FilterBar path="/together" filters={filters} range={range} />
        {!games.length ? (
          <NoGames path="/together" filters={filters} />
        ) : (
          <>
            <section className="panel sizes" aria-label="Record by group size">
              {sizes.map((size) => (
                <div key={size.size}>
                  <div><strong>{size.label}</strong><span className="big">{percent(size.rate)}</span></div>
                  <div className="split" aria-hidden="true">
                    <span style={{ width: `${size.rate ?? 0}%` }} />
                    <span style={{ width: `${size.rate === null ? 0 : 100 - size.rate}%` }} />
                  </div>
                  <div><span>{size.won} won</span><span>{size.lost} lost</span></div>
                </div>
              ))}
            </section>
            <div className="columns">
              <div style={{ flex: '1 1 520px' }}>
                <section className="panel table">
                  <h2 style={{ padding: '12px 8px 8px' }}>Games you played together</h2>
                  {games.slice(0, SHOWN).map((game, index) => <Game key={game.key} game={game} players={byId} icon={icon} open={index === 0} />)}
                  {games.length > SHOWN && <p className="note">The latest {SHOWN} of {games.length} games.</p>}
                </section>
              </div>
              <div style={{ flex: '1.2 1 560px' }}>
                <section className="panel">
                  <h2>Who wins with whom</h2>
                  <p>Win rate when two players are on the same team. Blue is above half, red is below, plain means fewer than three games.</p>
                  <div className="scroll">
                    <table className="pairs" style={{ minWidth: 100 + active.length * 78 }}>
                      <thead>
                        <tr><th scope="col" className="pin" aria-label="Player" />{active.map((player) => <th key={player.id} scope="col">{player.name}</th>)}</tr>
                      </thead>
                      <tbody>
                        {active.map((a) => (
                          <tr key={a.id}>
                            <th scope="row" className="left pin">{a.name}</th>
                            {active.map((b) => {
                              const record = tally(a === b ? [] : games.filter((game) => [a, b].every((player) => game.lines.some((line) => line.playerId === player.id))))
                              if (record.rate === null) return <td key={b.id}>{a === b ? '' : '–'}</td>
                              return (
                                <td key={b.id} style={{ background: shade(record.rate, record.games) }}>
                                  <strong>{percent(record.rate)}</strong>
                                  <small>{record.games === 1 ? '1 game' : `${record.games} games`}</small>
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="panel">
                  <h2>Better together?</h2>
                  <p>Each player’s games {filters.games === 'five' ? 'as a full five' : 'with someone from the group'}, next to the rest of their games.</p>
                  <div className="scroll">
                    <table style={{ minWidth: 520 }}>
                      <thead>
                        <tr>
                          <th scope="col" className="left pin">Player</th>
                          {['Win rate together', 'Otherwise', 'KDA together', 'Otherwise', 'Deaths together', 'Otherwise'].map((label, index) => <th key={index} scope="col">{label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {active.map((player) => {
                          const mine = all.filter((line) => line.playerId === player.id)
                          const together = mine.filter((line) => isTogether(line.group))
                          const apart = mine.filter((line) => !isTogether(line.group))
                          const deaths = (lines: typeof mine) => (lines.length ? sum(lines, 'deaths') / lines.length : null)
                          return (
                            <tr key={player.id}>
                              <th scope="row" className="left pin"><span className="who"><span>{player.name}<small>{together.length} and {apart.length} games</small></span></span></th>
                              <td><strong>{percent(winRate(together))}</strong></td><td>{percent(winRate(apart))}</td>
                              <td><strong>{decimal(kda(together))}</strong></td><td>{decimal(kda(apart))}</td>
                              <td><strong>{decimal(deaths(together))}</strong></td><td>{decimal(deaths(apart))}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </>
  )
}
