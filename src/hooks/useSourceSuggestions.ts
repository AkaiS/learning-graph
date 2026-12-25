import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { WebSourceSummary } from '@/api'
import { createLatest } from '@/lib/latest'

const MAX_SHOWN = 5

/**
 * Saved Web Sources whose title, site or URL contains `query` (the most recent when it is
 * empty), for TitleSearch to list under Wikipedia suggestions. Loads only while `active`.
 */
export function useSourceSuggestions(query: string, active: boolean): Array<WebSourceSummary> {
  const [rows, setRows] = useState<{ q: string; sources: Array<WebSourceSummary> } | null>(null)
  const q = query.trim()

  useEffect(() => {
    if (!active || /^https?:\/\//i.test(q)) { return }
    const latest = createLatest()
    const timer = setTimeout(() => {
      void latest.start(api.listWebSources(q || undefined), {
        done: (sources) => setRows({ q, sources: sources.slice(0, MAX_SHOWN) }),
        failed: () => {},
      })
    }, 150)
    return () => {
      latest.cancel()
      clearTimeout(timer)
    }
  }, [q, active])

  return active && rows?.q === q ? rows.sources : []
}
