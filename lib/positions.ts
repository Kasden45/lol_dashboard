import { POSITIONS } from './stats.ts'

const ALL = Object.keys(POSITIONS)

/**
 * How many of 1,000 players in each position, from top to support, take a summoner spell.
 * Counted in 246 ranked games on EUNE in December 2026.
 */
const SPELLS: Record<number, number[]> = {
  1: [0, 0, 0, 14, 0], // Cleanse
  3: [57, 2, 41, 49, 175], // Exhaust
  4: [947, 913, 996, 996, 961], // Flash
  6: [120, 47, 20, 33, 8], // Ghost
  7: [4, 2, 0, 28, 350], // Heal
  11: [0, 1000, 0, 0, 0], // Smite
  12: [266, 0, 321, 45, 12], // Teleport
  14: [585, 37, 579, 53, 484], // Ignite
  21: [20, 0, 43, 783, 10], // Barrier
}
/** Log of how well the spells fit a position. */
const spellScore = (spells: number[], position: string) =>
  spells.reduce((sum, spell) => sum + (SPELLS[spell] ? Math.log((SPELLS[spell][ALL.indexOf(position)] + 5) / 1000) : 0), 0)

/** How often something was played in each position, by Riot's position names. */
export type Counts = Partial<Record<string, number>>
export type Pick = {
  spells: number[]
  /** Games on this champion by anyone. */
  champion: Counts
  /** For a tracked player: their own games on this champion, and on any champion. */
  own?: { champion: Counts; all: Counts }
}

/** A game that a friend played on the champion says more than one by a stranger. */
const OWN_WEIGHT = 3

/** The share of games in a position. `extra` games are spread evenly, so that nothing rare counts as impossible. */
function share(counts: Counts, position: string, extra: number): number {
  const total = ALL.reduce((sum, one) => sum + (counts[one] ?? 0), 0)
  return ((counts[position] ?? 0) + extra) / (total + extra * ALL.length)
}

/**
 * The likeliest positions for a team of five, each used once. Riot doesn't give positions for live games.
 * Every way to divide them is scored by the champions, the summoner spells and what the friends usually play.
 */
export function assignPositions(team: Pick[]): string[] {
  const scores = team.map(({ spells, champion, own }) => ALL.map((position) => {
    const games = own ? Object.fromEntries(ALL.map((one) => [one, (champion[one] ?? 0) + OWN_WEIGHT * (own.champion[one] ?? 0)])) : champion
    return Math.log(share(games, position, 0.3))
      + (own ? Math.log(share(own.all, position, 1)) : 0)
      + spellScore(spells, position)
  }))
  let best: { score: number; places: number[] } = { score: -Infinity, places: [] }
  const place = (places: number[], score: number) => {
    if (places.length === team.length) {
      if (score > best.score) best = { score, places }
      return
    }
    ALL.forEach((_, index) => {
      if (!places.includes(index)) place([...places, index], score + scores[places.length][index])
    })
  }
  place([], 0)
  return best.places.map((index) => ALL[index])
}
