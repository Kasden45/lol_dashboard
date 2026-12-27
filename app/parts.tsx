import Link from 'next/link'
import { filterLink, readFilters, type Filters } from '../lib/filters.ts'
import type { Range } from '../lib/games.ts'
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
    const on = Object.entries(change).every(([name, value]) => name === 'back' || filters[name as keyof Filters] === value)
    return <Link key={label} href={filterLink(path, filters, change)} prefetch={false} scroll={false} aria-current={on ? 'true' : undefined}>{label}</Link>
  }
  const step = (label: string, back: number, possible: boolean) =>
    possible
      ? <Link href={filterLink(path, filters, { back })} prefetch={false} scroll={false}>{label}</Link>
      : <span>{label}</span>
  return (
    <div className="filters">
      <div className="choices" role="group" aria-label="Period">
        {choice('Week', { period: 'week', back: 0 })}
        {choice('Month', { period: 'month', back: 0 })}
        {choice('Season', { period: 'season', back: 0 })}
      </div>
      <div className="choices" role="group" aria-label="Move through time">
        {step('Earlier', filters.back + 1, range.hasEarlier)}
        {step('Later', filters.back - 1, filters.back > 0)}
      </div>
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
