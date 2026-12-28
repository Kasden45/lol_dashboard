import Form from 'next/form'
import Link from 'next/link'
import { db } from '../lib/db.ts'
import { filterLink, filterQuery, readFilters, type Filters } from '../lib/filters.ts'
import { dayOf, readLatest, TIME_ZONE, type Range } from '../lib/games.ts'
import { QUEUES } from '../lib/riot.ts'

const PAGES = [['/', 'Leaderboard'], ['/together', 'Together'], ['/player', 'Players'], ['/duel', 'Head-to-head'], ['/champions', 'Champions'], ['/challenge', 'Weekly challenge'], ['/admin', 'Admin']] as const

export type Path = (typeof PAGES)[number][0]

export function Header({ path, filters = readFilters({}) }: { path: Path; filters?: Filters }) {
  return (
    <header className="top">
      <div>
        <span className="brand">2KPI</span>
        <nav className="choices" aria-label="Pages">
          {PAGES.map(([page, label]) => (
            <Link key={page} href={page === '/challenge' || page === '/admin' ? page : filterLink(page, filters, {})} prefetch={false} aria-current={page === path ? 'page' : undefined}>{label}</Link>
          ))}
        </nav>
      </div>
    </header>
  )
}

export function FilterBar({ path, filters, range }: { path: Path; filters: Filters; range: Range }) {
  const choice = (label: string, change: Partial<Filters>) => {
    const on = Object.entries(change).every(([name, value]) => ['back', 'from', 'to'].includes(name) || filters[name as keyof Filters] === value)
    return <Link key={label} href={filterLink(path, filters, change)} prefetch={false} scroll={false} aria-current={on ? 'true' : undefined}>{label}</Link>
  }
  const step = (label: string, back: number, possible: boolean) =>
    possible
      ? <Link href={filterLink(path, filters, { back })} prefetch={false} scroll={false}>{label}</Link>
      : <span>{label}</span>
  // Custom starts from the days shown now, without the ones still to come.
  const today = dayOf(new Date())
  const lastDay = dayOf(new Date(range.to.getTime() - 1))
  const custom = { period: 'custom', back: 0, from: dayOf(range.from), to: lastDay < today ? lastDay : today } as const
  return (
    <div className="filters">
      <div className="choices" role="group" aria-label="Period">
        {choice('Week', { period: 'week', back: 0 })}
        {choice('Month', { period: 'month', back: 0 })}
        {choice('Season', { period: 'season', back: 0 })}
        {filters.period === 'custom' ? choice('Custom', { period: 'custom' }) : choice('Custom', custom)}
      </div>
      {filters.period === 'custom' ? (
        <Form key={`${filters.from} ${filters.to}`} action={path} scroll={false} prefetch={false} className="choices days" role="group" aria-label="Custom dates">
          {[...filterQuery({ ...filters, from: null, to: null })].map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <label>From <input type="date" name="from" defaultValue={filters.from!} min="2020-01-01" max="2099-12-31" required /></label>
          <label>to <input type="date" name="to" defaultValue={filters.to!} min="2020-01-01" max="2099-12-31" required /></label>
          <button type="submit">Show</button>
        </Form>
      ) : (
        <div className="choices" role="group" aria-label="Move through time">
          {step('Earlier', filters.back + 1, range.hasEarlier)}
          <strong className="dates">{range.dates}</strong>
          {step('Later', filters.back - 1, filters.back > 0)}
        </div>
      )}
      <div className="choices" role="group" aria-label="Games">
        {path !== '/together' && choice('All games', { games: 'all' })}
        {path !== '/together' ? choice('Played together', { games: 'together' }) : choice('Everyone together', { games: 'all' })}
        {choice('Full five', { games: 'five' })}
      </div>
      <div className="choices" role="group" aria-label="Queue">
        {choice('All queues', { queue: null })}
        {QUEUES.map((queue) => choice(queue.name, { queue: queue.id }))}
      </div>
      {path === '/' && (
        <>
          <div className="choices" role="group" aria-label="Who">
            {choice('Everyone', { who: 'everyone' })}
            {choice('Roster', { who: 'roster' })}
          </div>
          <div className="choices" role="group" aria-label="Counting">
            {choice('Per game', { total: false })}
            {choice('Totals', { total: true })}
          </div>
        </>
      )}
    </div>
  )
}

export function Result({ win, short }: { win: boolean; short?: boolean }) {
  return <span className={win ? 'result won' : 'result'}>{short ? (win ? 'W' : 'L') : win ? 'Win' : 'Loss'}</span>
}

export const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0')

/** Riot's champion IDs, such as MissFortune or JarvanIV, as people write them. */
export const championName = (id: string) =>
  id === 'MonkeyKing' ? 'Wukong' : id === 'FiddleSticks' ? 'Fiddlesticks' : id.replace(/([a-z])([A-Z])/g, '$1 $2')

export const queueName = (id: number) => QUEUES.find((queue) => queue.id === id)?.name ?? 'Other'

/** Shown when a page has no games to show: says when the latest ones were and links to their season. */
export async function NoGames({ path, filters, player }: { path: Path; filters: Filters; player?: { id: number; name: string } }) {
  // The page about games together calls them all "all games".
  const games = path === '/together' && filters.games === 'all' ? 'together' : filters.games
  const latest = await readLatest(db(), { queue: filters.queue, games }, player?.id)
  const kind = `${filters.queue ? `${queueName(filters.queue)} ` : ''}games${{ all: '', together: ' together', five: ' as a full five' }[games]}`
  const whose = player ? ` for ${player.name}` : ''
  if (!latest) return <p className="panel">No {kind} saved{whose} at all.</p>
  return (
    <p className="panel">
      No {kind}{whose} in this period. The latest one Riot provides is from {latest.endedAt.toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })}.{' '}
      <Link className="inline" href={filterLink(path, filters, { period: 'season', back: latest.seasonsBack })} prefetch={false}>Show that season</Link>
    </p>
  )
}
