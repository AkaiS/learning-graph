import { eq } from 'drizzle-orm'
import { db } from './db.ts'
import { nodes } from './schema.ts'
import { searchTitles } from './wikipedia.ts'

export async function nodeArticle(node: typeof nodes.$inferSelect): Promise<string | null> {
  if (node.articleTitle) { return node.articleTitle }
  const [top] = await searchTitles(node.term)
  if (!top) { return null }
  db.update(nodes).set({ articleTitle: top.title }).where(eq(nodes.id, node.id)).run()
  return top.title
}
