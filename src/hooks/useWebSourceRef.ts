import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { WebSourceRef } from '@/api'
import { createLatest } from '@/lib/latest'

export interface OpenWebSource extends WebSourceRef {
  isPdf: boolean
}

const known = new Map<string, OpenWebSource>()

/** Forgets a deleted Web Source, so a later lookup of `id` asks the server again. */
export function evictWebSourceRef(id: string): void {
  known.delete(id)
}

/** The title, site, and kind of a saved Web Source, for chips and headers that only have its id. */
export function useWebSourceRef(id: string | null): OpenWebSource | null {
  const [loaded, setLoaded] = useState<OpenWebSource | null>(null)

  useEffect(() => {
    if (!id || known.has(id)) { return }
    const latest = createLatest()
    const lookup = api.listWebSources().then((all) => {
      for (const s of all) { known.set(s.id, { id: s.id, title: s.title, siteName: s.siteName, isPdf: s.captureMethod === 'pdf_upload' }) }
      return known.get(id) ?? null
    })
    void latest.start(lookup, { done: setLoaded, failed: () => {} })
    return () => latest.cancel()
  }, [id])

  if (!id) { return null }
  return known.get(id) ?? (loaded?.id === id ? loaded : null)
}
