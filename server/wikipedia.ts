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

// Returns the cached copy unless refresh is set, which fetches the current
// revision from Wikipedia and replaces the cached copy.
export async function getArticle(rawTitle: string, { refresh = false } = {}): Promise<Article | null> {
  const title = normalizeTitle(rawTitle)
  const cached = refresh ? undefined : db.select().from(articles).where(eq(articles.title, title)).get()
  if (cached) return toArticle(cached)

  const res = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(title)}?redirect=true`,
    { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } },
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Wikipedia returned ${res.status} for ${title}`)

  const doc = await res.text()
  // After a redirect the response is for the target article. Its title is in
  // <link rel="dc:isVersionOf" href="//en.wikipedia.org/wiki/Title">. res.url is
  // no help: redirects land on /w/rest.php/v1/page/{Title}/html.
  const canonical = /<link rel="dc:isVersionOf" href="[^"]*\/wiki\/([^"#?]+)"/.exec(doc)?.[1]
  const resolved = canonical ? decodeURIComponent(canonical) : title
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
    revision: row.revision ?? null,
  }
}

export interface TitleSuggestion {
  title: string
  description: string | null
}

// Title search for the reader's search box. The "fuzzy" profile tolerates
// typos and missing punctuation ("ohms la" finds "Ohm's law").
export async function searchTitles(q: string): Promise<TitleSuggestion[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'prefixsearch',
    gpssearch: q,
    gpslimit: '8',
    gpsprofile: 'fuzzy',
    prop: 'description',
    redirects: '1',
  })
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, {
    headers: { 'User-Agent': USER_AGENT },
  })
  if (!res.ok) throw new Error(`Wikipedia search returned ${res.status}`)
  const body = (await res.json()) as {
    query?: { pages: Array<{ title: string; index: number; description?: string }> }
  }
  const pages = (body.query?.pages ?? []).sort((a, b) => a.index - b.index)
  const seen = new Set<string>()
  return pages
    .filter((p) => !seen.has(p.title) && seen.add(p.title))
    .map((p) => ({ title: p.title, description: p.description ?? null }))
}
