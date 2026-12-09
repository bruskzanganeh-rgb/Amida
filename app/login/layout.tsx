import type { Viewport } from 'next'
import type { ReactNode } from 'react'

export const viewport: Viewport = {
  themeColor: '#123337',
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
}

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children
}
