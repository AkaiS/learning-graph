import { createContext, use } from 'react'
import type { GraphNode, Source } from '@/api'

/** What a component that shows a Source can do with it. App provides it once, beside ConceptCatalogContext. */
export interface SourceActions {
  saveArticle: (title: string) => Promise<Source | null>
  open: (source: Source) => void
  /** Binds and unbinds until the Source is bound to exactly these Concept Nodes. Ends once the bindings are stored. */
  setConcepts: (source: Source, nodeIds: Array<string>) => Promise<void>
  /** Makes a Concept Node named after the Source, with the Source bound. It joins the active Domain unless `domainId` names another, or none (null). */
  newConcept: (source: Source, domainId?: string | null) => Promise<GraphNode | null>
}

export const SourceActionsContext = createContext<SourceActions>({
  saveArticle: () => Promise.resolve(null),
  open: () => {},
  setConcepts: () => Promise.resolve(),
  newConcept: () => Promise.resolve(null),
})

export function useSourceActions(): SourceActions {
  return use(SourceActionsContext)
}
