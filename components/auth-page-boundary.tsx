'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

/** Recovery has a session, but should remain a focused authentication task. */
export function AuthPageBoundary({ children, shell }: { children: ReactNode; shell: ReactNode }) {
  const pathname = usePathname()
  return pathname === '/reset-password' || pathname === '/forgot-password' ? children : shell
}
