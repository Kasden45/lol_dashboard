import { QUEUES } from './riot.ts'
import { STATS } from './stats.ts'

export type Period = 'week' | 'month' | 'season'
export type Filters = {
  period: Period
  /** How many weeks, months or seasons back. */
  back: number
  games: 'all' | 'together' | 'five'
  /** A queue ID, or null for all of them. */
  queue: number | null
  who: 'everyone' | 'roster'
  total: boolean
  sort: string
  reverse: boolean
}
export type Search = Record<string, string | string[] | undefined>

const DEFAULTS: Filters = { period: 'week', back: 0, games: 'all', queue: null, who: 'everyone', total: false, sort: 'lp', reverse: false }

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

/** Reads the filters from a page address. Anything unknown falls back to the default. */
export function readFilters(search: Search): Filters {
  const back = Number(search.back)
  return {
    period: pick(search.period, ['week', 'month', 'season'], DEFAULTS.period),
    back: Number.isInteger(back) && back > 0 && back <= 200 ? back : 0,
    games: pick(search.games, ['all', 'together', 'five'], DEFAULTS.games),
    queue: QUEUES.find((queue) => String(queue.id) === search.queue)?.id ?? null,
    who: pick(search.who, ['everyone', 'roster'], DEFAULTS.who),
    total: search.total === 'true',
    sort: pick(search.sort, ['lp', ...STATS.map((stat) => stat.key)], DEFAULTS.sort),
    reverse: search.reverse === 'true',
  }
}

/** The address of a page with some filters changed. Defaults are left out to keep it short. */
export function filterLink(path: string, filters: Filters, change: Partial<Filters>): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries({ ...filters, ...change })) {
    if (value !== DEFAULTS[name as keyof Filters]) query.set(name, String(value))
  }
  return query.size ? `${path}?${query}` : path
}
