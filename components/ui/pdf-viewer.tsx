'use client'

import dynamic from 'next/dynamic'

// PDF.js requires browser canvas APIs. Keep it out of server rendering and
// load the existing viewer only when a PDF preview is actually mounted.
export const PdfViewer = dynamic(
  () => import('./pdf-viewer-content').then(module => module.PdfViewer),
  { ssr: false, loading: () => <div className="h-[80vh] animate-pulse rounded-lg bg-muted" role="status" aria-label="Loading PDF" /> },
)
