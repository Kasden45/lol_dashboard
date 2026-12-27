const DATA_DRAGON = 'https://ddragon.leagueoflegends.com'

// Champions change every few weeks at most, so Next.js can reuse an answer for a day.
const load = async (path: string) => {
  const response = await fetch(DATA_DRAGON + path, { next: { revalidate: 86_400 }, signal: AbortSignal.timeout(5_000) } as RequestInit)
  if (!response.ok) throw new Error(`Data Dragon answered ${response.status} for ${path}`)
  return response.json()
}

/** Champion names by Riot's number, from Riot's own list of game data. */
export async function championNames(): Promise<Map<number, string>> {
  const [version] = (await load('/api/versions.json')) as string[]
  const { data } = (await load(`/cdn/${version}/data/en_US/champion.json`)) as { data: Record<string, { key: string; name: string }> }
  return new Map(Object.values(data).map((champion) => [Number(champion.key), champion.name]))
}
