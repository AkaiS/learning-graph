import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { Source } from '@/api'
import { subscribeSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

/** Every Source, newest first, or one Concept Node's Bound Sources. Reloaded whenever Sources or their bindings change. */
export function useSources(nodeId?: string) {
  const [loaded, setLoaded] = useState<{ nodeId?: string; sources: Array<Source> } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let seq = 0
    const load = () => {
      const mine = ++seq
      api.listSources(nodeId).then(
        (sources) => {
          if (mine !== seq) { return }
          setLoaded({ nodeId, sources })
          setError(null)
        },
        (error_: unknown) => {
          if (mine === seq) { setError(errorMessage(error_)) }
        },
      )
    }
    load()
    const unsubscribe = subscribeSourcesChanged(load)
    return () => {
      seq++
      unsubscribe()
    }
  }, [nodeId])

  return { sources: loaded && loaded.nodeId === nodeId ? loaded.sources : null, error }
}
