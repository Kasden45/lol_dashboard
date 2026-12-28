'use client'

/** A champion's picture, or an empty tile when there is none. The name is always beside it, so screen readers can skip it. */
export function ChampionIcon({ src }: { src: string | null }) {
  if (!src) return <i className="icon" />
  return <img className="icon" src={src} alt="" width={32} height={32} loading="lazy" onError={(event) => { event.currentTarget.style.visibility = 'hidden' }} />
}
