import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { WebSourceSummary } from '@/api'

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
    let cancelled = false
    const timer = setTimeout(() => {
      api
        .listWebSources(q || undefined)
        .then((sources) => {
          if (!cancelled) { setRows({ q, sources: sources.slice(0, MAX_SHOWN) }) }
        })
        .catch(() => {})
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [q, active])

  return active && rows?.q === q ? rows.sources : []
}
