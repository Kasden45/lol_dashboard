'use client'

import Link, { useLinkStatus } from 'next/link'
import { useEffect, useRef, useState } from 'react'

export type StatGroup = { name: string; stats: { field: string; label: string; href: string }[] }

/** Shows that a stat is loading, since the numbers can take a moment to change. */
function Waiting() {
  return useLinkStatus().pending ? <span className="waiting" role="status" aria-label="Loading" /> : null
}

function Chips({ groups, chosen }: { groups: StatGroup[]; chosen: string }) {
  return (
    <div className="stat-choice">
      {groups.map((group) => (
        <div key={group.name} role="group" aria-label={`Stats: ${group.name}`}>
          <strong>{group.name}</strong>
          <div>
            {group.stats.map((stat) => (
              <Link key={stat.field} href={stat.href} prefetch={false} scroll={false} aria-current={stat.field === chosen ? 'true' : undefined}>{stat.label}<Waiting /></Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** All stats as buttons. Once they are scrolled out of view, a bar at the top of the screen offers the same choice. */
export function StatChoice({ groups, chosen, label }: { groups: StatGroup[]; chosen: string; label: string }) {
  const chips = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const [passed, setPassed] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      const above = !entry.isIntersecting && entry.boundingClientRect.top < 0
      setPassed(above)
      if (!above) setOpen(false)
    })
    observer.observe(chips.current!)
    return () => observer.disconnect()
  }, [])

  // The list stays open until the page shows the new stat.
  useEffect(() => setOpen(false), [chosen])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      bar.current?.querySelector('button')?.focus()
    }
    const onPress = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
    }
  }, [open])

  return (
    <>
      <div ref={chips}><Chips groups={groups} chosen={chosen} /></div>
      {passed && (
        <div ref={bar} className="stat-bar">
          <div>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
              <span>Stat</span> <strong>{label}</strong> <span className="change">{open ? 'Close ▴' : 'Change ▾'}</span>
            </button>
            {open && <Chips groups={groups} chosen={chosen} />}
          </div>
        </div>
      )}
    </>
  )
}
