/** Remembers, per browser, which leaderboard columns someone turned on or off. */
export const COLUMNS_COOKIE = 'columns'

/** The cookie lists only the columns changed from their default, so stats the admin adds later still show up. */
export const isOn = (toggled: string, field: string, byDefault: boolean) => toggled.split('.').includes(field) !== byDefault

export function toggle(toggled: string, field: string): string {
  const fields = toggled.split('.').filter(Boolean)
  return (fields.includes(field) ? fields.filter((one) => one !== field) : [...fields, field]).join('.')
}

/** Turns all the given columns on or off, and keeps the choices for columns that aren't listed at the moment. */
export function setAll(toggled: string, columns: { field: string; byDefault: boolean }[], on: boolean): string {
  return columns.reduce((all, { field, byDefault }) => isOn(all, field, byDefault) === on ? all : toggle(all, field), toggled)
}
