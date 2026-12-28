import type { Timeline } from './riot.ts'

/** What a match's timeline adds to a player's stats. The names are ours, not Riot's. */
export type TimelineStats = { soloDeaths: number; longestWithoutDying: number; unspentGold: number | null }

/** Works out the stats of a player, who has a number from 1 to 10 in the match. */
export function timelineStats({ info: { frames } }: Timeline, participantId: number): TimelineStats {
  const deaths = frames.flatMap((frame) => frame.events).filter((event) => event.type === 'CHAMPION_KILL' && event.victimId === participantId)
  const last = frames[frames.length - 1]
  // Riot has its own longest life, but it leaves out the time after the last death, and is 0 for someone who never died.
  const moments = [0, ...deaths.map((death) => death.timestamp), last.timestamp]
  const longest = Math.max(...moments.slice(1).map((moment, index) => moment - moments[index]))
  return {
    // Killer 0 is a turret, minion or monster.
    soloDeaths: deaths.filter((death) => death.killerId && !death.assistingParticipantIds?.length).length,
    longestWithoutDying: Math.round(longest / 6_000) / 10,
    unspentGold: last.participantFrames?.[participantId]?.currentGold ?? null,
  }
}
