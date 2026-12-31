'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { COLUMNS_COOKIE, isOn, setAll, toggle } from '../lib/columns.ts'

type Group = { name: string; columns: { field: string; label: string; byDefault: boolean }[] }

/** Turns leaderboard columns on and off for this browser only. */
export function ColumnPicker({ groups, toggled: saved }: { groups: Group[]; toggled: string }) {
  const router = useRouter()
  const [toggled, setToggled] = useState(saved)
  const [loading, startLoading] = useTransition()
  const save = (value: string) => {
    setToggled(value)
    document.cookie = `${COLUMNS_COOKIE}=${value}; path=/; max-age=${value ? 365 * 24 * 60 * 60 : 0}; samesite=lax`
    startLoading(() => router.refresh())
  }
  const all = groups.flatMap((group) => group.columns)
  const on = all.filter((column) => isOn(toggled, column.field, column.byDefault)).length
  return (
    <details className="picker" aria-busy={loading}>
      <summary>Columns <span className="quiet">{on} of {all.length} shown</span></summary>
      <p>
        <button type="button" onClick={() => save(setAll(toggled, all, true))}>Select all</button>
        <button type="button" onClick={() => save(setAll(toggled, all, false))}>Deselect all</button>
      </p>
      <div>
        {groups.map((group) => (
          <fieldset key={group.name}>
            <legend>{group.name}</legend>
            {group.columns.map(({ field, label, byDefault }) => (
              <label key={field}>
                <input type="checkbox" checked={isOn(toggled, field, byDefault)} onChange={() => save(toggle(toggled, field))} />{label}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <p className="quiet">Only you see this choice, in this browser. {toggled && <button type="button" onClick={() => save('')}>Back to the usual columns</button>}</p>
    </details>
  )
}
