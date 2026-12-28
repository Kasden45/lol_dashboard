import { QUEUES } from './riot.ts'
import { POSITIONS } from './stats.ts'

export type Period = 'week' | 'month' | 'season' | 'custom'
export type Filters = {
  period: Period
  /** How many weeks, months or seasons back. */
  back: number
  /** The first and last day of a custom period, as YYYY-MM-DD. Null for the other periods. */
  from: string | null
  to: string | null
  games: 'all' | 'together' | 'five'
  /** A queue ID, or null for all of them. */
  queue: number | null
  who: 'everyone' | 'roster'
  total: boolean
  /** A stat's field, or 'lp'. The page checks that the stat is shown. */
  sort: string
  reverse: boolean
  /** The player whose page is open, or the left one in a comparison. */
  player: number | null
  rival: number | null
  /** One of Riot's position names, or null for all of them. */
  position: string | null
  /** How the champions are listed. */
  order: 'games' | 'record'
}
export type Search = Record<string, string | string[] | undefined>

const DEFAULTS: Filters = { period: 'week', back: 0, from: null, to: null, games: 'all', queue: null, who: 'everyone', total: false, sort: 'lp', reverse: false, player: null, rival: null, position: null, order: 'games' }

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

const readId = (value: unknown) => (typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null)

const readDay = (value: unknown) =>
  typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) && new Date(`${value}T00:00Z`).toJSON()?.startsWith(value) ? value : null

/** Reads the filters from a page address. Anything unknown falls back to the default. */
export function readFilters(search: Search): Filters {
  const back = Number(search.back)
  // Two days in the wrong order are swapped. A custom period needs both, or the default period is shown.
  const [from = null, to = null] = [readDay(search.from), readDay(search.to)].filter((day) => day !== null).sort()
  const custom = search.period === 'custom' && to !== null
  return {
    period: custom ? 'custom' : pick(search.period, ['week', 'month', 'season'], DEFAULTS.period),
    from: custom ? from : null,
    to: custom ? to : null,
    back: !custom && Number.isInteger(back) && back > 0 && back <= 200 ? back : 0,
    games: pick(search.games, ['all', 'together', 'five'], DEFAULTS.games),
    queue: QUEUES.find((queue) => String(queue.id) === search.queue)?.id ?? null,
    who: pick(search.who, ['everyone', 'roster'], DEFAULTS.who),
    total: search.total === 'true',
    sort: typeof search.sort === 'string' && /^\w{1,80}$/.test(search.sort) ? search.sort : DEFAULTS.sort,
    reverse: search.reverse === 'true',
    player: readId(search.player),
    rival: readId(search.rival),
    position: typeof search.position === 'string' && Object.hasOwn(POSITIONS, search.position) ? search.position : null,
    order: pick(search.order, ['games', 'record'], DEFAULTS.order),
  }
}

/** The filters as they stand in a page address. Defaults are left out to keep it short. */
export function filterQuery(filters: Filters): URLSearchParams {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(filters)) {
    if ((name === 'from' || name === 'to') && filters.period !== 'custom') continue
    if (value !== DEFAULTS[name as keyof Filters]) query.set(name, String(value))
  }
  return query
}

/** The address of a page with some filters changed. */
export function filterLink(path: string, filters: Filters, change: Partial<Filters>): string {
  const query = filterQuery({ ...filters, ...change })
  return query.size ? `${path}?${query}` : path
}
