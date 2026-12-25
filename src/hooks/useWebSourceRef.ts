import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { WebSourceRef, WebSourceSummary } from '@/api'

export interface OpenWebSource extends WebSourceRef {
  isPdf: boolean
}

const known = new Map<string, OpenWebSource>()

/** Forgets a deleted Web Source, so a later lookup of `id` asks the server again. */
export function evictWebSourceRef(id: string): void {
  known.delete(id)
}

export function rememberWebSourceRef({ id, title, siteName, captureMethod }: WebSourceSummary): void {
  known.set(id, { id, title, siteName, isPdf: captureMethod === 'pdf_upload' })
}

/** The title, site, and kind of a saved Web Source, for chips and headers that only have its id. */
export function useWebSourceRef(id: string | null): OpenWebSource | null {
  const [loaded, setLoaded] = useState<OpenWebSource | null>(null)

  useEffect(() => {
    if (!id || known.has(id)) { return }
    let cancelled = false
    void api
      .listWebSources()
      .then((all) => {
        for (const s of all) { rememberWebSourceRef(s) }
        if (!cancelled) { setLoaded(known.get(id) ?? null) }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [id])

  if (!id) { return null }
  return known.get(id) ?? (loaded?.id === id ? loaded : null)
}
