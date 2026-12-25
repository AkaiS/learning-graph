import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '@/api'
import type { VerifiedState } from '@/components/VerifiedToggle'
import { createLatest } from '@/lib/latest'
import { subscribeNotesChanged } from '@/lib/notesSignal'
import { errorMessage } from '../../../shared/errorMessage'
import type { Host, LiveQuotes } from './host'

/**
 * "Verified · N" for the page in the tab: the quotes that correct Notes cite in the saved Web
 * Source, painted on the live page. `live` says how many of the last painted quotes the page has.
 */
export function useLiveQuotes(webSourceId: string | null, host: Host) {
  const [loaded, setLoaded] = useState<{ id: string; quotes: Array<string> } | null>(null)
  const [on, setOn] = useState(false)
  const [painted, setPainted] = useState<{ id: string; live: LiveQuotes | null; error: string | null } | null>(null)

  useEffect(() => {
    if (webSourceId === null) { return }
    const latest = createLatest()
    const load = () => {
      void latest.start(api.getVerifiedPassages({ webSourceId }), {
        done: (rows) => setLoaded({ id: webSourceId, quotes: [...new Set(rows.map((row) => row.sourcePassage.quote))] }),
        failed: () => {},
      })
    }
    load()
    const unsubscribe = subscribeNotesChanged(load)
    return () => {
      latest.cancel()
      unsubscribe()
      setOn(false)
      setPainted(null)
    }
  }, [webSourceId])

  const quotes = useMemo(() => (loaded && loaded.id === webSourceId ? loaded.quotes : []), [loaded, webSourceId])

  const paint = useCallback((id: string, wanted: Array<string>) => {
    host.highlight(wanted).then(
      (live) => {
        if (live) { setPainted({ id, live, error: null }) }
      },
      (error: unknown) => setPainted({ id, live: null, error: errorMessage(error) }),
    )
  }, [host])

  useEffect(() => {
    if (on && webSourceId !== null && quotes.length > 0) { paint(webSourceId, quotes) }
  }, [on, webSourceId, quotes, paint])

  const verified: VerifiedState = {
    count: quotes.length,
    on,
    scoped: false,
    toggle: () => {
      if (on) { host.clearHighlight() }
      setPainted(null)
      setOn(!on)
    },
  }
  const shown = painted?.id === webSourceId ? painted : null
  return {
    verified,
    live: shown?.live ?? null,
    error: shown?.error ?? null,
    /** Paints one cited quote on the live page. */
    show: (quote: string) => {
      if (webSourceId !== null) { paint(webSourceId, [quote]) }
    },
  }
}
