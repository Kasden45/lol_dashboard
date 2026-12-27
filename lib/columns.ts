/** Remembers, per browser, which leaderboard columns someone turned on or off. */
export const COLUMNS_COOKIE = 'columns'

/** The cookie lists only the columns changed from their default, so stats the admin adds later still show up. */
export const isOn = (toggled: string, field: string, byDefault: boolean) => toggled.split('.').includes(field) !== byDefault

export function toggle(toggled: string, field: string): string {
  const fields = toggled.split('.').filter(Boolean)
  return (fields.includes(field) ? fields.filter((one) => one !== field) : [...fields, field]).join('.')
}
