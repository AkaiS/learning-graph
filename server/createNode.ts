import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { freeSpotNear } from '../shared/graphPlacement.ts'
import type { Source } from '../shared/types.ts'
import { bindSource, setPrimaryArticle } from './conceptSources.ts'
import { db } from './db.ts'
import { addMember } from './domains.ts'
import { nodes } from './schema.ts'

type NodeRow = typeof nodes.$inferSelect

function placeNewNode() {
  const all = db.select({ x: nodes.x, y: nodes.y }).from(nodes).all()
  const center = all.length === 0
    ? { x: 0, y: 0 }
    : { x: all.reduce((sum, n) => sum + n.x, 0) / all.length, y: all.reduce((sum, n) => sum + n.y, 0) / all.length }
  return freeSpotNear(center, all)
}

function insertNode(
  { term, spot, domainId, autoResolveWikipedia }: { term: string; spot?: { x: number; y: number }; domainId: string | null; autoResolveWikipedia: boolean },
  bind: (nodeId: string) => void,
): NodeRow {
  return db.transaction(() => {
    const id = randomUUID()
    db.insert(nodes)
      .values({ id, term, ...(spot ?? placeNewNode()), createdAt: new Date().toISOString(), autoResolveWikipedia })
      .run()
    if (domainId) { addMember(domainId, id) }
    bind(id)
    const row = db.select().from(nodes).where(eq(nodes.id, id)).get()
    if (!row) { throw new Error('The Concept Node was not saved') }
    return row
  })
}

export function createNode(input: {
  term: string
  articleTitle: string | null
  spot?: { x: number; y: number }
  domainId: string | null
  autoResolveWikipedia: boolean
}): NodeRow {
  return insertNode(input, (id) => { if (input.articleTitle) { setPrimaryArticle(id, input.articleTitle) } })
}

/** A Concept Node named after the Source. One made from a page or PDF never looks up a Wikipedia article. */
export function createNodeFromSource(source: Source, domainId: string | null): NodeRow {
  return insertNode(
    { term: source.title, domainId, autoResolveWikipedia: source.kind === 'wikipedia' },
    (id) => { bindSource(id, source.id) },
  )
}
