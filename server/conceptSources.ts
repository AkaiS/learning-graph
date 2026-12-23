import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Source } from '../shared/types.ts'
import { displayTitle } from './articleLinks.ts'
import { db } from './db.ts'
import { nodes, nodeSources, sources } from './schema.ts'
import type { webSources } from './schema.ts'

/*
 * Bound Sources, and `nodes.article_title`: the primary Wikipedia Source that the knowledge pipeline reads.
 * A Concept Node has a primary exactly when a Wikipedia Source is bound to it, and the primary is one of those.
 * Only this module writes `article_title`, so that stays true. Callers run refreshSourceClaims() on `primaryChanged`.
 */

type NodeRow = typeof nodes.$inferSelect
type SourceRow = typeof sources.$inferSelect
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export interface BindingChange {
  node: NodeRow
  primaryChanged: boolean
}

interface SavedSource {
  source: Source
  created: boolean
}

const now = () => new Date().toISOString()
const nodeRow = (id: string) => db.select().from(nodes).where(eq(nodes.id, id)).get()
const binding = (nodeId: string, sourceId: string) => and(eq(nodeSources.nodeId, nodeId), eq(nodeSources.sourceId, sourceId))

function toSource(row: SourceRow, nodeIds: Array<string>): Source {
  const { id, title, addedAt } = row
  if (row.kind === 'wikipedia' && row.wikipediaTitle) {
    return { id, title, addedAt, nodeIds, kind: row.kind, wikipediaTitle: row.wikipediaTitle }
  }
  if (row.kind !== 'wikipedia' && row.webSourceId) { return { id, title, addedAt, nodeIds, kind: row.kind, webSourceId: row.webSourceId } }
  throw new Error(`Source ${id} does not match its kind`)
}

function withNodeIds(rows: Array<SourceRow>): Array<Source> {
  const nodeIds = new Map<string, Array<string>>()
  for (const b of db.select().from(nodeSources).orderBy(asc(nodeSources.boundAt)).all()) {
    nodeIds.set(b.sourceId, [...(nodeIds.get(b.sourceId) ?? []), b.nodeId])
  }
  return rows.map((row) => toSource(row, nodeIds.get(row.id) ?? []))
}

/** Newest first. */
export function listSources(): Array<Source> {
  return withNodeIds(db.select().from(sources).orderBy(desc(sources.addedAt)).all())
}

/** In the order they were bound. */
export function boundSources(nodeId: string): Array<Source> {
  const rows = db
    .select({ source: sources })
    .from(nodeSources)
    .innerJoin(sources, eq(sources.id, nodeSources.sourceId))
    .where(eq(nodeSources.nodeId, nodeId))
    .orderBy(asc(nodeSources.boundAt), sql`${nodeSources}.rowid`)
    .all()
  return withNodeIds(rows.map((r) => r.source))
}

export function getSource(id: string): Source | null {
  const row = db.select().from(sources).where(eq(sources.id, id)).get()
  return row ? withNodeIds([row])[0] : null
}

/** Saves the article as a Source, or returns the one already saved. `title` must be past redirects. */
export function saveWikipediaSource(title: string): SavedSource {
  const wikipediaTitle = displayTitle(title)
  if (!wikipediaTitle) { throw new Error('A Wikipedia Source needs a title') }
  const inserted = db
    .insert(sources)
    .values({ id: randomUUID(), kind: 'wikipedia', wikipediaTitle, title: wikipediaTitle, addedAt: now() })
    .onConflictDoNothing({ target: sources.wikipediaTitle })
    .returning()
    .get()
  const row = inserted ?? db.select().from(sources).where(eq(sources.wikipediaTitle, wikipediaTitle)).get()
  if (!row) { throw new Error(`Could not save “${wikipediaTitle}”`) }
  return { source: withNodeIds([row])[0], created: !!inserted }
}

/** Writes the Source of a Web Source inside the transaction that wrote the `web_sources` row. */
export function saveWebSourceRow(tx: DbTx, row: Pick<typeof webSources.$inferSelect, 'id' | 'title' | 'pdfHash' | 'capturedAt'>): void {
  tx.insert(sources)
    .values({ id: randomUUID(), kind: row.pdfHash ? 'pdf' : 'web', webSourceId: row.id, title: row.title, addedAt: row.capturedAt })
    .onConflictDoUpdate({ target: sources.webSourceId, set: { title: row.title } })
    .run()
}

function addBinding(nodeId: string, sourceId: string) {
  db.insert(nodeSources).values({ nodeId, sourceId, boundAt: now() }).onConflictDoNothing().run()
}

function writePrimary(nodeId: string, articleTitle: string | null) {
  db.update(nodes).set({ articleTitle, lastUnderstandingCheck: null }).where(eq(nodes.id, nodeId)).run()
}

function changeFrom(before: NodeRow): BindingChange {
  const node = nodeRow(before.id) ?? before
  return { node, primaryChanged: node.articleTitle !== before.articleTitle }
}

/**
 * Makes the article the Concept Node's primary, saving and binding its Source first. The old primary stays bound.
 * `null` unbinds the primary. Returns null when there is no such Concept Node.
 */
export function setPrimaryArticle(nodeId: string, title: string | null): BindingChange | null {
  return db.transaction(() => {
    const before = nodeRow(nodeId)
    if (!before) { return null }
    if (title !== null) {
      const { source } = saveWikipediaSource(title)
      addBinding(nodeId, source.id)
      writePrimary(nodeId, source.title)
      return changeFrom(before)
    }
    const primary = before.articleTitle === null
      ? undefined
      : db.select().from(sources).where(eq(sources.wikipediaTitle, before.articleTitle)).get()
    return primary ? unbindSource(nodeId, primary.id) : changeFrom(before)
  })
}

/**
 * Auto-resolve's search hit. A learner may bind or unbind a Source while the search runs, so this writes
 * only to a Concept Node that still wants one. Returns the primary the Concept Node ends up with.
 */
export function autoResolveArticle(nodeId: string, title: string): string | null {
  const node = nodeRow(nodeId)
  if (!node) { return null }
  if (node.articleTitle !== null || !node.autoResolveWikipedia) { return node.articleTitle }
  return setPrimaryArticle(nodeId, title)?.node.articleTitle ?? null
}

/** Binds a Source. A Wikipedia Source becomes the primary of a Concept Node that has none. Returns null when either is missing. */
export function bindSource(nodeId: string, sourceId: string): BindingChange | null {
  return db.transaction(() => {
    const before = nodeRow(nodeId)
    const source = db.select().from(sources).where(eq(sources.id, sourceId)).get()
    if (!before || !source) { return null }
    addBinding(nodeId, sourceId)
    if (before.articleTitle === null && source.wikipediaTitle !== null) { writePrimary(nodeId, source.wikipediaTitle) }
    return changeFrom(before)
  })
}

/**
 * Unbinds a Source. When it was the primary, the earliest-bound Wikipedia Source left takes its place. With none
 * left the Concept Node also stops auto-resolving, so search does not bring back what the learner removed.
 */
export function unbindSource(nodeId: string, sourceId: string): BindingChange | null {
  return db.transaction(() => {
    const before = nodeRow(nodeId)
    const source = db.select().from(sources).where(eq(sources.id, sourceId)).get()
    if (!before || !source) { return null }
    const removed = db.delete(nodeSources).where(binding(nodeId, sourceId)).run().changes > 0
    if (!removed || source.wikipediaTitle === null || source.wikipediaTitle !== before.articleTitle) { return changeFrom(before) }
    const next = boundSources(nodeId).find((s) => s.kind === 'wikipedia')
    writePrimary(nodeId, next?.title ?? null)
    if (!next) { db.update(nodes).set({ autoResolveWikipedia: false }).where(eq(nodes.id, nodeId)).run() }
    return changeFrom(before)
  })
}
