import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

/** The group's password opens the pages. The admin password also opens the admin panel. */
const PASSWORDS = { group: 'SITE_PASSWORD', admin: 'ADMIN_PASSWORD' } as const
export type Role = keyof typeof PASSWORDS

export const passwordIsSet = (role: Role) => Boolean(process.env[PASSWORDS[role]])

const same = (a: string, b: string) => {
  const hash = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(a), hash(b))
}

/** What the cookie must hold. It follows from the password, so changing the password signs everyone out. */
const token = (role: Role) => createHmac('sha256', process.env[PASSWORDS[role]]!).update(`2KPI ${role}`).digest('hex')

async function hasRole(role: Role): Promise<boolean> {
  const cookie = (await cookies()).get(role)?.value
  return passwordIsSet(role) && cookie !== undefined && same(cookie, token(role))
}

/** Without a password set, nobody gets in. */
export const hasAccess = async () => (await hasRole('group')) || (await hasRole('admin'))

/** Every page that shows data calls this first. */
export async function requireAccess() {
  if (!(await hasAccess())) redirect('/login')
}

/** The admin page and every admin action call this first, since actions can be called without opening the page. */
export async function requireAdmin() {
  if (!(await hasRole('admin'))) redirect('/login?for=admin')
}

export async function signIn(role: Role, password: string): Promise<boolean> {
  if (!passwordIsSet(role) || !same(password, process.env[PASSWORDS[role]]!)) return false
  ;(await cookies()).set(role, token(role), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 180 * 24 * 60 * 60,
  })
  return true
}
