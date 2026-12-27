const DATA_DRAGON = 'https://ddragon.leagueoflegends.com'

// Champions change every few weeks at most, so Next.js can reuse an answer for a day.
const load = async (path: string) => {
  const response = await fetch(DATA_DRAGON + path, { next: { revalidate: 86_400 }, signal: AbortSignal.timeout(5_000) } as RequestInit)
  if (!response.ok) throw new Error(`Data Dragon answered ${response.status} for ${path}`)
  return response.json()
}

export type Champion = { name: string; icon: string }

/** Champions by Riot's number, from Riot's own list of game data. */
export async function readChampions(): Promise<Map<number, Champion>> {
  const [version] = (await load('/api/versions.json')) as string[]
  const { data } = (await load(`/cdn/${version}/data/en_US/champion.json`)) as { data: Record<string, { key: string; name: string; image: { full: string } }> }
  return new Map(Object.values(data).map(({ key, name, image }) => [Number(key), { name, icon: `${DATA_DRAGON}/cdn/${version}/img/champion/${image.full}` }]))
}
