import { redirect } from 'next/navigation'
import { passwordIsSet, signIn } from '../../lib/access.ts'

export const dynamic = 'force-dynamic'

async function submit(form: FormData) {
  'use server'
  if (await signIn(String(form.get('password') ?? ''))) redirect('/')
  // Slows down guessing.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  redirect('/login?wrong=1')
}

export default async function Login({ searchParams }: { searchParams: Promise<{ wrong?: string }> }) {
  const { wrong } = await searchParams
  return (
    <main>
      <form action={submit} className="panel sign-in">
        <h1>2KPI</h1>
        {passwordIsSet() ? (
          <>
            <label>Group password<input name="password" type="password" autoComplete="current-password" required autoFocus /></label>
            {wrong && <p className="problem" role="alert">That password isn’t right. Try again.</p>}
            <button type="submit">Open the dashboard</button>
          </>
        ) : (
          <p>The site is locked until its owner sets SITE_PASSWORD in Vercel and deploys again.</p>
        )}
      </form>
    </main>
  )
}
