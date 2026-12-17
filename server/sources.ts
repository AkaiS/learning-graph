import { eq } from 'drizzle-orm'
import { db } from './db.ts'
import { nodes } from './schema.ts'
import { searchTitles } from './wikipedia.ts'

type NodeRow = typeof nodes.$inferSelect

// A learner-named Concept Node (autoResolveWikipedia false) is never bound to a Wikipedia
// article by search. Only choosing an article by hand gives it one.

export async function nodeArticle(node: NodeRow): Promise<string | null> {
  if (node.articleTitle) { return node.articleTitle }
  if (!node.autoResolveWikipedia) { return null }
  const [top] = await searchTitles(node.term)
  if (!top) { return null }
  db.update(nodes).set({ articleTitle: top.title }).where(eq(nodes.id, node.id)).run()
  return top.title
}

/** Gives each article-less node that allows lookup its top Wikipedia search hit, in place. Search failures are skipped. */
export async function resolveNodeArticles(all: Array<NodeRow>): Promise<void> {
  for (const n of all.filter((n) => !n.articleTitle && n.autoResolveWikipedia)) {
    const [top] = await searchTitles(n.term).catch(() => [])
    if (!top) { continue }
    n.articleTitle = top.title
    db.update(nodes).set({ articleTitle: top.title }).where(eq(nodes.id, n.id)).run()
  }
}
