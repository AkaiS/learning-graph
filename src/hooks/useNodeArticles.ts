import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { MatchingArticle } from '@/api'
import { subscribeNotesChanged } from '@/lib/notesSignal'

/** The Matching Articles of one Concept Node, reloaded whenever Notes change. */
export function useNodeArticles(nodeId: string): Array<MatchingArticle> | null {
  const [state, setState] = useState<{ nodeId: string; articles: Array<MatchingArticle> } | null>(null)

  useEffect(() => {
    let seq = 0
    const load = () => {
      const mine = ++seq
      api
        .getMatchingArticles(nodeId)
        .then((articles) => {
          if (mine === seq) { setState({ nodeId, articles }) }
        })
        .catch(() => {})
    }
    load()
    const unsubscribe = subscribeNotesChanged(load)
    return () => {
      seq++
      unsubscribe()
    }
  }, [nodeId])

  return state?.nodeId === nodeId ? state.articles : null
}
