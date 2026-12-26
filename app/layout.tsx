import type { Metadata } from 'next'
import type { ReactNode } from 'react'

export const metadata: Metadata = { title: '2KPI', robots: { index: false } }

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 24, background: '#0d2b30', color: '#eef6f2', fontFamily: 'system-ui, sans-serif' }}>
        {children}
        <footer>
          <small>2KPI isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games.</small>
        </footer>
      </body>
    </html>
  )
}
