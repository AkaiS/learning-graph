import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { Source } from '@/api'
import type { LoadStatus } from '@/lib/loadStatus'
import { subscribeSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

interface SourceList {
  status: LoadStatus
  // The last list that loaded. With status 'failed' it can be out of date.
  sources: Array<Source> | null
  error: string | null
}

const NOT_LOADED: SourceList = { status: 'loading', sources: null, error: null }

/** Every Source, newest first, or one Concept Node's Bound Sources. Reloaded whenever Sources or their bindings change. */
export function useSources(nodeId?: string) {
  const [loaded, setLoaded] = useState<{ nodeId?: string; list: SourceList }>({ nodeId, list: NOT_LOADED })
  const lastLoad = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let seq = 0
    const update = (change: (list: SourceList) => SourceList) =>
      setLoaded((prev) => ({ nodeId, list: change(prev.nodeId === nodeId ? prev.list : NOT_LOADED) }))
    const load = () => {
      const mine = ++seq
      lastLoad.current = api.listSources(nodeId).then(
        (sources) => {
          if (mine === seq) { update(() => ({ status: 'loaded', sources, error: null })) }
        },
        (error_: unknown) => {
          if (mine === seq) { update((list) => ({ ...list, status: 'failed', error: errorMessage(error_) })) }
        },
      )
    }
    load()
    const unsubscribe = subscribeSourcesChanged(() => {
      update((list) => (list.status === 'failed' ? { ...list, status: 'loading' } : list))
      load()
    })
    return () => {
      seq++
      unsubscribe()
    }
  }, [nodeId])

  /** Ends once no reload is running, so the list holds every change made before the call. */
  const settled = useCallback(async () => {
    let seen: Promise<void>
    do {
      seen = lastLoad.current
      await seen
    } while (seen !== lastLoad.current)
  }, [])

  return { ...(loaded.nodeId === nodeId ? loaded.list : NOT_LOADED), settled }
}
