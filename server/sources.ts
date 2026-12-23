import { autoResolveArticle } from './conceptSources.ts'
import type { nodes } from './schema.ts'
import { searchTitles } from './wikipedia.ts'

type NodeRow = typeof nodes.$inferSelect

export async function nodeArticle(node: NodeRow): Promise<string | null> {
  if (node.articleTitle) { return node.articleTitle }
  if (!node.autoResolveWikipedia) { return null }
  const [top] = await searchTitles(node.term)
  return top ? autoResolveArticle(node.id, top.title) : null
}

/** Gives each article-less node that allows lookup its top Wikipedia search hit, in place. Search failures are skipped. */
export async function resolveNodeArticles(all: Array<NodeRow>): Promise<void> {
  for (const n of all.filter((n) => !n.articleTitle && n.autoResolveWikipedia)) {
    const [top] = await searchTitles(n.term).catch(() => [])
    if (top) { n.articleTitle = autoResolveArticle(n.id, top.title) }
  }
}
