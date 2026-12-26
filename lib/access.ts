import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

const COOKIE = 'group'

export const passwordIsSet = () => Boolean(process.env.SITE_PASSWORD)

const same = (a: string, b: string) => {
  const hash = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(a), hash(b))
}

/** What the cookie must hold. It follows from the password, so changing the password signs everyone out. */
const token = () => createHmac('sha256', process.env.SITE_PASSWORD!).update('2KPI group').digest('hex')

/** Every page that shows data calls this first. Without a password set, nobody gets in. */
export async function requireAccess() {
  const cookie = (await cookies()).get(COOKIE)?.value
  if (!passwordIsSet() || !cookie || !same(cookie, token())) redirect('/login')
}

export async function signIn(password: string): Promise<boolean> {
  if (!passwordIsSet() || !same(password, process.env.SITE_PASSWORD!)) return false
  ;(await cookies()).set(COOKIE, token(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 180 * 24 * 60 * 60,
  })
  return true
}
