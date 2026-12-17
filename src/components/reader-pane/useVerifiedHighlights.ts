import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { api } from '@/api'
import type { Article, VerifiedPassage } from '@/api'
import { clearVerifiedHighlights, setVerifiedHighlights } from '@/components/reader-pane/passageHighlight'
import { subscribeNotesChanged } from '@/lib/notesSignal'
import { loadVerifiedHighlights, saveVerifiedHighlights } from '@/lib/persistence'

interface Options {
  // The article on screen; a preview has no Notes, so it has no verified sections.
  article: Article | null
  isPreview: boolean
  contentRef: RefObject<HTMLDivElement | null>
  html: string
  // The `verified` URL param: 'all', a Concept Node id, or null to follow the saved preference.
  verified: string | null
  onVerifiedChange: (verified: string | null) => void
}

function distinctPassages(rows: Array<VerifiedPassage>) {
  const seen = new Map<string, VerifiedPassage['sourcePassage']>()
  for (const { sourcePassage: p } of rows) { seen.set(`${p.paragraphId}\u0000${p.quote}`, p) }
  return [...seen.values()]
}

/**
 * Paints the Source Passages that `correct` Note Judgments cite in the open article. On by
 * the saved preference, or by the URL's `verified` param, which can also limit the passages
 * to one Concept Node's Notes. Reloads whenever Notes change.
 */
export function useVerifiedHighlights({ article, isPreview, contentRef, html, verified, onVerifiedChange }: Options) {
  const [preferred, setPreferred] = useState(loadVerifiedHighlights)
  const [loaded, setLoaded] = useState<{ key: string; rows: Array<VerifiedPassage> } | null>(null)
  const on = verified !== null || preferred
  const nodeId = verified && verified !== 'all' ? verified : undefined
  // A preview has no Notes. A Web Source is matched by id, a Wikipedia article by title.
  const webSourceId = !article || isPreview ? null : (article.webSourceId ?? null)
  const articleTitle = !article || isPreview || webSourceId ? null : article.title
  const scopeKey = webSourceId || articleTitle ? `${webSourceId ?? ''}\u0000${articleTitle ?? ''}\u0000${nodeId ?? ''}` : null

  useEffect(() => {
    if (!scopeKey) { return }
    const query = webSourceId ? { webSourceId, nodeId } : { article: articleTitle ?? undefined, nodeId }
    let seq = 0
    const load = () => {
      const mine = ++seq
      api
        .getVerifiedPassages(query)
        .then((rows) => {
          if (mine === seq) { setLoaded({ key: scopeKey, rows }) }
        })
        .catch(() => {})
    }
    load()
    const unsubscribe = subscribeNotesChanged(load)
    return () => {
      seq++
      unsubscribe()
    }
  }, [scopeKey, webSourceId, articleTitle, nodeId])

  const rows = loaded && loaded.key === scopeKey ? loaded.rows : null
  const passages = useMemo(() => distinctPassages(rows ?? []), [rows])

  useLayoutEffect(() => {
    const root = contentRef.current
    if (!root) { return }
    if (on && passages.length > 0) { setVerifiedHighlights(root, passages) }
    else { clearVerifiedHighlights(root) }
  }, [contentRef, html, on, passages])

  useEffect(() => () => clearVerifiedHighlights(null), [])

  function toggle() {
    const next = !on
    setPreferred(next)
    saveVerifiedHighlights(next)
    if (!next && verified !== null) { onVerifiedChange(null) }
  }

  return { count: passages.length, on, scoped: nodeId !== undefined, toggle }
}
