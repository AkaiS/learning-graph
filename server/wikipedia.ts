import { eq } from 'drizzle-orm'
import type { Article } from '../shared/types.ts'
import { db } from './db.ts'
import { articles } from './schema.ts'

const USER_AGENT = 'LearningGraph/0.1 (personal local study tool)'

// "ohm's law" -> "Ohm's_law", matching Wikipedia's title form.
export function normalizeTitle(raw: string): string {
  const t = raw.trim().replace(/\s+/g, '_')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export async function getArticle(rawTitle: string): Promise<Article | null> {
  const title = normalizeTitle(rawTitle)
  const cached = db.select().from(articles).where(eq(articles.title, title)).get()
  if (cached) return toArticle(cached)

  const res = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(title)}?redirect=true`,
    { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } },
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Wikipedia returned ${res.status} for ${title}`)

  // After a redirect, res.url names the target article.
  const resolved = decodeURIComponent(new URL(res.url).pathname.split('/').pop() ?? title)
  const doc = await res.text()
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(doc)?.[1] ?? doc
  const revision = Number(/"(\d+)\//.exec(res.headers.get('etag') ?? '')?.[1]) || null

  const row = {
    title: resolved,
    html: body,
    canonicalUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(resolved)}`,
    fetchedAt: new Date().toISOString(),
    revision,
  }
  db.insert(articles).values(row).onConflictDoUpdate({ target: articles.title, set: row }).run()
  return toArticle(row)
}

function toArticle(row: typeof articles.$inferSelect): Article {
  return {
    title: row.title.replace(/_/g, ' '),
    html: row.html,
    canonicalUrl: row.canonicalUrl,
    fetchedAt: row.fetchedAt,
  }
}
