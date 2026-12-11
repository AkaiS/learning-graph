import { useState } from 'react'
import type { GraphNode } from '@/api'
import type { AddedConcept } from '@/components/AddToGraph'
import type { MobileReaderConfig } from '@/components/ReaderPane'

interface Options {
  phone: boolean
  mobile: MobileReaderConfig | undefined
  activeDomainId: string | null
  onAddArticleNode: (title: string) => Promise<GraphNode | null>
  onAdded: () => void
}

// Adds the article to the active domain at once; AddedToast names the domain and offers Change.
// On the phone the new node is not selected, so the reader stays on screen.
export function useAddArticle({ phone, mobile, activeDomainId, onAddArticleNode, onAdded }: Options) {
  const [added, setAdded] = useState<AddedConcept | null>(null)
  const [adding, setAdding] = useState(false)

  async function addArticleNow(title: string) {
    if (adding) { return }
    setAdding(true)
    try {
      const created = await (phone && mobile ? mobile.onCreateNodeForNote(title) : onAddArticleNode(title))
      if (created) {
        onAdded()
        setAdded({ nodeId: created.id, term: created.term, domainId: activeDomainId })
      }
    } finally {
      setAdding(false)
    }
  }

  return { added, setAdded, adding, addArticleNow }
}
