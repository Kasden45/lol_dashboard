import type { Timeline } from './riot.ts'
import { POSITIONS } from './stats.ts'

/** What a match's timeline adds to a player's stats. The names are ours, not Riot's. */
export type TimelineStats = {
  soloDeaths: number
  longestWithoutDying: number
  unspentGold: number | null
  levelDifferenceAt10: number | null
  xpDifferenceAt10: number | null
  levelDifferenceAt15: number | null
  xpDifferenceAt15: number | null
}

/** Works out the stats of a player, who has a number from 1 to 10 in the match. */
export function timelineStats({ info: { frames } }: Timeline, participantId: number, position: string | null): TimelineStats {
  const deaths = frames.flatMap((frame) => frame.events).filter((event) => event.type === 'CHAMPION_KILL' && event.victimId === participantId)
  const last = frames[frames.length - 1]
  // Riot has its own longest life, but it leaves out the time after the last death, and is 0 for someone who never died.
  const moments = [0, ...deaths.map((death) => death.timestamp), last.timestamp]
  const longest = Math.max(...moments.slice(1).map((moment, index) => moment - moments[index]))
  const [at10, at15] = [10, 15].map((minute) => lead(frames, minute, participantId, position))
  return {
    // Killer 0 is a turret, minion or monster.
    soloDeaths: deaths.filter((death) => death.killerId && !death.assistingParticipantIds?.length).length,
    longestWithoutDying: Math.round(longest / 6_000) / 10,
    unspentGold: last.participantFrames?.[participantId]?.currentGold ?? null,
    levelDifferenceAt10: at10?.level ?? null,
    xpDifferenceAt10: at10?.xp ?? null,
    levelDifferenceAt15: at15?.level ?? null,
    xpDifferenceAt15: at15?.xp ?? null,
  }
}

/** How far a player is ahead of their lane opponent at a minute, or null when the game was over by then or the opponent isn't known. */
function lead(frames: Timeline['info']['frames'], minute: number, participantId: number, position: string | null) {
  // Riot numbers each team from top to support, so the opponent is five further on or back.
  if (Object.keys(POSITIONS)[(participantId - 1) % 5] !== position) return null
  // Frames come a fraction of a second after each full minute, and the last one when the game ends.
  const frame = frames.find(({ timestamp }) => timestamp >= minute * 60_000 && timestamp < (minute + 1) * 60_000)
  const own = frame?.participantFrames?.[participantId]
  const opponent = frame?.participantFrames?.[participantId <= 5 ? participantId + 5 : participantId - 5]
  return own && opponent ? { level: own.level - opponent.level, xp: own.xp - opponent.xp } : null
}
