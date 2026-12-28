import { requireAdmin } from '../../lib/access.ts'
import { readNewFields, readPlayerStatus, readSeasons, type PlayerStatus } from '../../lib/admin.ts'
import { hasBackupStore, readBackupState } from '../../lib/backup.ts'
import { db } from '../../lib/db.ts'
import { readStats, TIME_ZONE } from '../../lib/games.ts'
import { canTotal, isRiotField, isWorkedOut, SECTIONS } from '../../lib/stats.ts'
import { challengeRule, readChallenge, readIdeas, readTitles, votingIsOn, weekStart, type Idea, type Title } from '../../lib/weekly.ts'
import { Header } from '../parts.tsx'
import {
  addPlayerAction, addStatAction, pickChallengeAction, relabelAction, removeAction, removeIdeaAction, removeTitleAction, retryAction,
  saveIdeaAction, saveSeasonAction, saveStatAction, saveTitleAction, votingAction,
} from './actions.ts'

const STYLES = [['count', 'Number'], ['minutes', 'Seconds, shown as minutes'], ['rate', 'Already an average'], ['percent', 'Percentage'], ['best', 'Record in one game'], ['difference', 'Lead or deficit']] as const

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
  const [thisWeek, nextWeek] = await Promise.all([weekStart(sql), weekStart(sql, 1)])
  const [titles, ideas, voting, current, next] = await Promise.all([
    readTitles(sql), readIdeas(sql), votingIsOn(sql), readChallenge(sql, thisWeek), readChallenge(sql, nextWeek),
  ])
  const backup = await readBackupState(sql)
  const options = stats.map((stat) => <option key={stat.field} value={stat.field}>{stat.label}</option>)
  const totals = stats.filter(canTotal).map((stat) => <option key={stat.field} value={stat.field}>{stat.label}</option>)
  const titleFields = (title?: Title) => (
    <>
      {title && <input type="hidden" name="id" value={title.id} />}
      <label>Title<input name="name" defaultValue={title?.name} maxLength={40} required autoComplete="off" /></label>
      <label>Goes to<select name="highest" defaultValue={String(title?.highest ?? true)}><option value="true">Highest</option><option value="false">Lowest</option></select></label>
      <label>Stat<select name="field" defaultValue={title?.field}><option value="lp">LP, Solo/Duo</option>{options}</select></label>
      <label className="wide">Teasing line<input name="tease" defaultValue={title?.tease} maxLength={100} autoComplete="off" /></label>
    </>
  )
  const ideaFields = (idea?: Idea) => (
    <>
      {idea && <input type="hidden" name="id" value={idea.id} />}
      <label>Challenge<input name="name" defaultValue={idea?.name} maxLength={40} required autoComplete="off" /></label>
      <label>Most<select name="field" defaultValue={idea?.field}>{totals}</select></label>
      <label>Games that count
        <select name="best" defaultValue={idea?.best ?? 'all'}>
          <option value="all">All games</option>
          {[...new Set([1, 3, 5, 10, idea?.best ?? 5])].sort((a, b) => a - b).map((best) => <option key={best} value={best}>{best === 1 ? 'Best game' : `Best ${best}`}</option>)}
        </select>
      </label>
    </>
  )
  const pick = (week: 'this' | 'next', chosen: string | undefined) => (
    <form action={pickChallengeAction} className="fields">
      <input type="hidden" name="week" value={week} />
      <label>{week === 'this' ? 'This week' : 'Next week'}{chosen ? `: ${chosen}` : ''}
        <select name="idea" defaultValue={ideas.find((idea) => idea.name === chosen)?.id ?? ''} required={week === 'this'}>
          <option value="" disabled={week === 'this'}>{week === 'this' ? 'Choose' : voting ? 'Leave it to the vote' : 'Take turns'}</option>
          {ideas.map((idea) => <option key={idea.id} value={idea.id}>{idea.name}</option>)}
        </select>
      </label>
      <button type="submit">Set</button>
    </form>
  )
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

        <section className="panel" id="challenge">
          <h2>Weekly challenge</h2>
          <p>A new challenge starts every Monday. {voting ? 'The group votes for the next one, unless you pick it here.' : 'You pick the next one here. Otherwise the ideas take turns.'}</p>
          {notice('challenge')}
          <div className="fields">
            {pick('this', current?.name)}
            {pick('next', next?.name)}
            <form action={votingAction}><button type="submit" name="voting" value={voting ? 'off' : 'on'}>{voting ? 'Turn voting off' : 'Turn voting on'}</button></form>
          </div>
          {ideas.map((idea) => (
            <details key={idea.id} className="entry-details">
              <summary><span>{idea.name}</span><span className="quiet">{challengeRule(idea, stats)}</span></summary>
              <form action={saveIdeaAction} className="fields">
                {ideaFields(idea)}
                <button type="submit">Save</button>
                <button type="submit" formAction={removeIdeaAction} formNoValidate>Remove</button>
              </form>
            </details>
          ))}
          <form action={saveIdeaAction} className="fields">{ideaFields()}<button type="submit" className="main">Add challenge</button></form>
        </section>

        <section className="panel" id="titles">
          <h2>Weekly titles</h2>
          <p>Counts go to the highest total of the week. Averages and lowest scores need at least 3 games.</p>
          {notice('titles')}
          {titles.map((title) => (
            <details key={title.id} className="entry-details">
              <summary>
                <span>{title.name}</span>
                <span className="quiet">{title.highest ? 'Highest' : 'Lowest'}, {title.field === 'lp' ? 'LP' : stats.find((stat) => stat.field === title.field)?.label}</span>
              </summary>
              <form action={saveTitleAction} className="fields">
                {titleFields(title)}
                <button type="submit">Save</button>
                <button type="submit" formAction={removeTitleAction} formNoValidate>Remove</button>
              </form>
            </details>
          ))}
          <form action={saveTitleAction} className="fields">{titleFields()}<button type="submit" className="main">Add title</button></form>
        </section>

        <section className="panel" id="stats">
          <h2>Stats on the leaderboard</h2>
          <p>Every field Riot returns is already saved, so a stat you add also covers past games. The leaderboard starts with LP and the main stats, and everyone can turn columns on and off for themselves.</p>
          <p>Riot leaves some fields out of some games, and averages skip those games. Turn on “Missing means zero” for things that didn’t happen in those games, such as teleport takedowns, but not for times, such as when the first Baron fell.</p>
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
                <label>Group
                  <select name="section" defaultValue={stat.section}>{Object.entries(SECTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                </label>
                <label className="tick"><input type="checkbox" name="shown" defaultChecked={stat.shown} />Show it</label>
                <label className="tick"><input type="checkbox" name="low" defaultChecked={stat.low} />Lowest is best</label>
                {isRiotField(stat.field) && <label className="tick"><input type="checkbox" name="missingZero" defaultChecked={stat.missingZero} />Missing means zero</label>}
                <button type="submit">Save</button>
              </form>
              {isRiotField(stat.field) && <p className="quiet">Riot field: {stat.field}</p>}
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
        <section className="panel">
          <h2>LP backup</h2>
          <p>Riot doesn’t provide past LP, so the site saves a copy of it every week.</p>
          {!hasBackupStore() ? <p className="problem">Copies aren’t being saved yet. Connect a private Blob store to this project in Vercel, then redeploy.</p>
            : backup.error ? <p className="problem">The last copy failed: {backup.error}. The site tries again every hour.</p>
            : !backup.saved && <p>The first copy is saved within 10 minutes.</p>}
          {backup.saved && <p>Last copy: {day(backup.saved)}.</p>}
        </section>
      </main>
    </>
  )
}
