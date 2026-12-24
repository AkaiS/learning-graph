import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { MatchingArticle } from '@/api'
import { createLatest } from '@/lib/latest'
import { subscribeNotesChanged } from '@/lib/notesSignal'

/** The Matching Articles of one Concept Node, reloaded whenever Notes change. */
export function useNodeArticles(nodeId: string): Array<MatchingArticle> | null {
  const [state, setState] = useState<{ nodeId: string; articles: Array<MatchingArticle> } | null>(null)

  useEffect(() => {
    const latest = createLatest()
    const load = () => void latest.start(api.getMatchingArticles(nodeId), {
      done: (articles) => setState({ nodeId, articles }),
      failed: () => {},
    })
    load()
    const unsubscribe = subscribeNotesChanged(load)
    return () => {
      latest.cancel()
      unsubscribe()
    }
  }, [nodeId])

  return state?.nodeId === nodeId ? state.articles : null
}
