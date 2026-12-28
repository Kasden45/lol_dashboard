const REGION = 'https://europe.api.riotgames.com'
const PLATFORM = 'https://eun1.api.riotgames.com'

/** Queues that count, with the ranked ladder each one belongs to. Clash has no LP. */
export const QUEUES = [
  { id: 420, name: 'Solo/Duo', ladder: 'RANKED_SOLO_5x5' },
  { id: 440, name: 'Flex', ladder: 'RANKED_FLEX_SR' },
  { id: 700, name: 'Clash', ladder: null },
  { id: 710, name: 'Ranked 5s', ladder: 'RANKED_PREMADE_5x5' },
] as const

export type Account = { puuid: string; gameName: string; tagLine: string }
export type RankEntry = { queueType: string; tier: string; rank: string; leaguePoints: number; wins: number; losses: number }
export type Participant = { puuid: string; teamId: number; win: boolean; gameEndedInEarlySurrender?: boolean; [field: string]: unknown }
export type Match = {
  metadata: { matchId: string }
  info: {
    queueId: number
    gameStartTimestamp: number
    gameEndTimestamp?: number
    gameDuration: number
    gameVersion: string
    participants: Participant[]
  }
}

/** Everything that happened in a match, with a frame for every minute. */
export type Timeline = {
  info: {
    frames: {
      timestamp: number
      events: { type: string; timestamp: number; killerId?: number; victimId?: number; assistingParticipantIds?: number[] }[]
      participantFrames?: Record<string, { currentGold: number; level: number; xp: number }>
    }[]
  }
}

/** A game being played. Riot leaves out positions, scores and gold, and the IDs of players who hide their name. */
export type ActiveGame = {
  gameId: number
  mapId: number
  gameMode: string
  gameQueueConfigId?: number
  /** 0 while the game loads. */
  gameStartTime: number
  participants: { puuid?: string | null; teamId: number; championId: number; spell1Id: number; spell2Id: number }[]
}

export class RiotError extends Error {
  status: number
  constructor(status: number, path: string) {
    super(`Riot answered ${status} for ${path}`)
    this.status = status
  }
}

/** There is no time left for another request in this run. */
export class OutOfTime extends Error {}

// A personal key allows 20 requests a second and 100 every 2 minutes. Stay below both,
// with room for the main page, which asks about live games while an update runs.
const LIMITS = [
  { requests: 18, ms: 1_050 },
  { requests: 78, ms: 121_000 },
]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class Riot {
  requests = 0
  private sent: number[] = []
  private key: string | undefined
  private deadline: number

  /** Requests that could not finish waiting before `deadline` throw OutOfTime. */
  constructor(key: string | undefined, deadline: number) {
    this.key = key
    this.deadline = deadline
  }

  accountByRiotId(gameName: string, tagLine: string) {
    return this.get<Account>(REGION, `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`)
  }

  accountByPuuid(puuid: string) {
    return this.get<Account>(REGION, `/riot/account/v1/accounts/by-puuid/${puuid}`)
  }

  /** The server that the player's League account is on, such as eun1. */
  async server(puuid: string): Promise<string> {
    return (await this.get<{ region: string }>(REGION, `/riot/account/v1/region/by-game/lol/by-puuid/${puuid}`)).region
  }

  ranks(puuid: string) {
    return this.get<RankEntry[]>(PLATFORM, `/lol/league/v4/entries/by-puuid/${puuid}`)
  }

  match(id: string) {
    return this.get<Match>(REGION, `/lol/match/v5/matches/${id}`)
  }

  timeline(id: string) {
    return this.get<Timeline>(REGION, `/lol/match/v5/matches/${id}/timeline`)
  }

  /** The game a player is in right now, or null. */
  async activeGame(puuid: string): Promise<ActiveGame | null> {
    try {
      return await this.get<ActiveGame>(PLATFORM, `/lol/spectator/v5/active-games/by-summoner/${puuid}`)
    } catch (error) {
      if (error instanceof RiotError && error.status === 404) return null
      throw error
    }
  }

  /** Every match in a queue, newest first, or only those that started after `since`. */
  async matchIds(puuid: string, queue: number, since?: Date): Promise<string[]> {
    const ids: string[] = []
    const from = since ? `&startTime=${Math.floor(since.getTime() / 1000)}` : ''
    for (;;) {
      const page = await this.get<string[]>(
        REGION,
        `/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=${queue}${from}&start=${ids.length}&count=100`,
      )
      ids.push(...page)
      if (page.length < 100) return ids
    }
  }

  private async get<T>(host: string, path: string): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.waitForSlot()
      let response: Response
      try {
        response = await fetch(host + path, {
          headers: this.key ? { 'X-Riot-Token': this.key } : {},
          signal: AbortSignal.timeout(20_000),
          cache: 'no-store',
        })
        if (response.ok) return (await response.json()) as T
      } catch (error) {
        if (attempt === 3) throw error
        await this.wait(1_000 * attempt)
        continue
      }
      const retry = response.status === 429 || response.status >= 500
      if (!retry || attempt === 3) throw new RiotError(response.status, path.replace(/by-(puuid|summoner)\/[^/?]+/, 'by-$1/…'))
      await this.wait(1_000 * (Number(response.headers.get('retry-after')) || 2 * attempt))
    }
  }

  private async waitForSlot() {
    const now = Date.now()
    const waits = LIMITS.map(({ requests, ms }) => {
      const oldest = this.sent.at(-requests)
      return oldest === undefined ? 0 : oldest + ms - now
    })
    await this.wait(Math.max(0, ...waits))
    this.sent.push(Date.now())
    if (this.sent.length > 100) this.sent.shift()
    this.requests++
  }

  private async wait(ms: number) {
    if (Date.now() + ms >= this.deadline) throw new OutOfTime('Out of time, continuing in the next update')
    if (ms > 0) await sleep(ms)
  }
}
