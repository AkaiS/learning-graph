import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { Source } from '@/api'
import { createLatest } from '@/lib/latest'
import { subscribeSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

/** Every Source, newest first, or one Concept Node's Bound Sources. Reloaded whenever Sources or their bindings change. */
export function useSources(nodeId?: string) {
  const [loaded, setLoaded] = useState<{ nodeId?: string; sources: Array<Source> } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const latest = createLatest()
    const load = () => void latest.start(api.listSources(nodeId), {
      done: (sources) => {
        setLoaded({ nodeId, sources })
        setError(null)
      },
      failed: (error_) => setError(errorMessage(error_)),
    })
    load()
    const unsubscribe = subscribeSourcesChanged(load)
    return () => {
      latest.cancel()
      unsubscribe()
    }
  }, [nodeId])

  return { sources: loaded && loaded.nodeId === nodeId ? loaded.sources : null, error }
}
