import { redirect } from 'next/navigation'
import { passwordIsSet, signIn, type Role } from '../../lib/access.ts'

export const dynamic = 'force-dynamic'

const FORMS = {
  group: { title: '2KPI', label: 'Group password', button: 'Open the dashboard', page: '/', setting: 'SITE_PASSWORD' },
  admin: { title: '2KPI admin', label: 'Admin password', button: 'Open the admin panel', page: '/admin', setting: 'ADMIN_PASSWORD' },
}

async function submit(role: Role, form: FormData) {
  'use server'
  const safeRole = role === 'admin' ? 'admin' : 'group'
  if (await signIn(safeRole, String(form.get('password') ?? ''))) redirect(FORMS[safeRole].page)
  // Slows down guessing.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  redirect(`/login?for=${safeRole}&wrong=1`)
}

export default async function Login({ searchParams }: { searchParams: Promise<{ wrong?: string; for?: string }> }) {
  const search = await searchParams
  const role: Role = search.for === 'admin' ? 'admin' : 'group'
  const { title, label, button, setting } = FORMS[role]
  return (
    <main>
      <form action={submit.bind(null, role)} className="panel sign-in">
        <h1>{title}</h1>
        {passwordIsSet(role) ? (
          <>
            <label>{label}<input name="password" type="password" autoComplete="current-password" required autoFocus /></label>
            {search.wrong && <p className="problem" role="alert">That password isn’t right. Try again.</p>}
            <button type="submit">{button}</button>
          </>
        ) : (
          <p>This is locked until the site’s owner sets {setting} in Vercel and deploys again.</p>
        )}
      </form>
    </main>
  )
}
