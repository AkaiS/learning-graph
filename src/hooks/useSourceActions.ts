import { createContext, use } from 'react'
import type { GraphNode, Source } from '@/api'

/** What a component that shows a Source can do with it. App provides it once, beside ConceptCatalogContext. */
export interface SourceActions {
  saveArticle: (title: string) => Promise<Source | null>
  open: (source: Source) => void
  /** Binds and unbinds until the Source is bound to exactly these Concept Nodes. */
  setConcepts: (source: Source, nodeIds: Array<string>) => void
  /** Makes a Concept Node named after the Source, in the active Domain, with the Source bound. */
  newConcept: (source: Source) => Promise<GraphNode | null>
}

export const SourceActionsContext = createContext<SourceActions>({
  saveArticle: () => Promise.resolve(null),
  open: () => {},
  setConcepts: () => {},
  newConcept: () => Promise.resolve(null),
})

export function useSourceActions(): SourceActions {
  return use(SourceActionsContext)
}
