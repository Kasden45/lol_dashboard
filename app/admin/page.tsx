import { requireAdmin } from '../../lib/access.ts'
import { readNewFields, readPlayerStatus, readSeasons, type PlayerStatus } from '../../lib/admin.ts'
import { db } from '../../lib/db.ts'
import { readStats, TIME_ZONE } from '../../lib/games.ts'
import { isWorkedOut } from '../../lib/stats.ts'
import { Header } from '../parts.tsx'
import { addPlayerAction, addStatAction, relabelAction, removeAction, retryAction, saveSeasonAction, saveStatAction } from './actions.ts'

const STYLES = [['count', 'Number'], ['minutes', 'Seconds, shown as minutes'], ['rate', 'Already an average'], ['percent', 'Percentage']] as const

const count = (games: number) => (games === 1 ? '1 game' : `${games.toLocaleString('en-GB')} games`)
const day = (date: Date) => date.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })

function status(player: PlayerStatus): string {
  if (!player.listed) return 'Waiting for the next update'
  const total = player.games + player.waiting
  if (player.waiting) return `Loading, ${player.games.toLocaleString('en-GB')} of ${count(total)}`
  return player.games ? `${count(player.games)}, oldest from ${day(player.oldest!)}` : 'No games in these queues'
}

type Search = Promise<{ section?: string; message?: string; failed?: string }>

export default async function Admin({ searchParams }: { searchParams: Search }) {
  await requireAdmin()
  const { section, message, failed } = await searchParams
  const sql = db()
  const [players, stats, newFields, seasons] = await Promise.all([readPlayerStatus(sql), readStats(sql), readNewFields(sql), readSeasons(sql)])
  const notice = (name: string) =>
    section === name && message ? <p role="status" className={failed ? 'problem' : 'saved'}>{message}</p> : null

  return (
    <>
      <Header path="/admin" />
      <main className="admin">
        <h1>Admin</h1>

        <section className="panel" id="players">
          <h2>Players</h2>
          <p>A new player’s past games load as far back as Riot keeps them. LP counts from the day they’re added.</p>
          {notice('players')}
          <form action={addPlayerAction} className="fields">
            <label>Riot ID<input name="riotId" placeholder="Name#EUNE" required autoComplete="off" /></label>
            <label>Add as<select name="kind"><option value="friend">Friend</option><option value="roster">Roster</option></select></label>
            <button type="submit" className="main">Add player</button>
          </form>
          {players.map((player) => (
            <div key={player.id} className="entry">
              <div>
                <strong>{player.name}</strong> <span className="quiet">#{player.tag}, {player.kind}</span>
                <div className="quiet">{status(player)}{player.failed > 0 && `, ${count(player.failed)} failed`}</div>
                {player.error && <div className="problem">{player.error}</div>}
              </div>
              <div className="fields">
                {player.failed > 0 && <form action={retryAction}><input type="hidden" name="id" value={player.id} /><button type="submit">Try failed games again</button></form>}
                <form action={relabelAction}>
                  <input type="hidden" name="id" value={player.id} />
                  <button type="submit" name="kind" value={player.kind === 'roster' ? 'friend' : 'roster'}>
                    {player.kind === 'roster' ? 'Move to friends' : 'Move to roster'}
                  </button>
                </form>
                <details>
                  <summary>Remove</summary>
                  <form action={removeAction}>
                    <p>This deletes {player.name}’s LP history, which Riot can’t give back.</p>
                    <input type="hidden" name="id" value={player.id} />
                    <button type="submit" className="danger">Delete {player.name}</button>
                  </form>
                </details>
              </div>
            </div>
          ))}
        </section>

        <section className="panel" id="stats">
          <h2>Stats on the leaderboard</h2>
          <p>Every field Riot returns is already saved, so a stat you add also covers past games. LP is always shown.</p>
          {notice('stats')}
          <form action={addStatAction} className="fields">
            <label>Add a Riot field
              <input name="field" list="fields" required autoComplete="off" placeholder="Start typing, such as turret" />
              <datalist id="fields">{newFields.map(({ field }) => <option key={field} value={field} />)}</datalist>
            </label>
            <button type="submit" className="main">Add stat</button>
          </form>
          {stats.map((stat) => (
            <details key={stat.field} className="entry-details">
              <summary><span>{stat.label}</span><span className="quiet">{stat.shown ? 'Shown' : 'Hidden'}</span></summary>
              <form action={saveStatAction} className="fields">
                <input type="hidden" name="field" value={stat.field} />
                <label>Name<input name="label" defaultValue={stat.label} maxLength={40} required /></label>
                <label className="wide">Explanation<input name="what" defaultValue={stat.what} maxLength={200} /></label>
                {!isWorkedOut(stat.field) && (
                  <label>Kind of number
                    <select name="style" defaultValue={stat.style}>{STYLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  </label>
                )}
                <label className="tick"><input type="checkbox" name="shown" defaultChecked={stat.shown} />Show it</label>
                <label className="tick"><input type="checkbox" name="low" defaultChecked={stat.low} />Lowest is best</label>
                <button type="submit">Save</button>
              </form>
              {!isWorkedOut(stat.field) && <p className="quiet">Riot field: {stat.field}</p>}
            </details>
          ))}
        </section>

        <section className="panel" id="seasons">
          <h2>Seasons</h2>
          <p>Riot’s match data doesn’t name the season, so add each new one here. It starts at noon on the day you choose.</p>
          {notice('seasons')}
          <form action={saveSeasonAction} className="fields">
            <label>Name<input name="name" placeholder="2027" required autoComplete="off" /></label>
            <label>First day<input name="day" type="date" required /></label>
            <button type="submit" className="main">Save season</button>
          </form>
          {seasons.map((season) => (
            <div key={season.name} className="entry"><strong>{season.name}</strong><span className="quiet">Starts {day(new Date(season.day))}</span></div>
          ))}
        </section>
      </main>
    </>
  )
}
