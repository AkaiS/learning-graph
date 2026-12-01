import { eq, inArray } from 'drizzle-orm'
import type { Article } from '../shared/types.ts'
import { db } from './db.ts'
import { articles, redirects } from './schema.ts'

// Wikimedia's User-Agent policy asks for contact details; clients without them
// are rate-limited more strictly.
const USER_AGENT = 'LearningGraph/0.1 (personal local study tool; akai.senghor@gmail.com)'

// "ohm's law" -> "Ohm's_law", matching Wikipedia's title form.
export function normalizeTitle(raw: string): string {
  const t = raw.trim().replaceAll(/\s+/g, '_')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// Returns the cached copy unless refresh is set, which fetches the current
// revision from Wikipedia and replaces the cached copy.
export async function getArticle(rawTitle: string, { refresh = false } = {}): Promise<Article | null> {
  const title = normalizeTitle(rawTitle)
  const cached = refresh ? undefined : db.select().from(articles).where(eq(articles.title, title)).get()
  if (cached) { return toArticle(cached) }

  const res = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(title)}?redirect=true`,
    { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } },
  )
  if (res.status === 404) { return null }
  if (!res.ok) { throw new Error(`Wikipedia returned ${res.status} for ${title}`) }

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
    title: row.title.replaceAll('_', ' '),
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

// Thrown when Wikipedia answers 429. retryAfter is in seconds, from the
// Retry-After header, or null when Wikipedia sent none.
export class WikipediaRateLimitError extends Error {
  retryAfter: number | null

  constructor(retryAfter: number | null) {
    super(
      retryAfter
        ? `Wikipedia is rate-limiting this app's searches. Try again in ${retryAfter} s.`
        : "Wikipedia is rate-limiting this app's searches. Try again in a few seconds.",
    )
    this.retryAfter = retryAfter
  }
}

// Search results by lowercased query. Wikipedia's search ignores case, so
// "Wave" and "wave" share one entry. Entries expire after SEARCH_TTL_MS; the
// cache keeps at most SEARCH_CACHE_MAX queries, dropping the oldest first.
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000
const SEARCH_CACHE_MAX = 1000
const searchCache = new Map<string, { at: number; rows: Array<TitleSuggestion> }>()

// Title search for the reader's search box. The "fuzzy" profile tolerates
// typos and missing punctuation ("ohms la" finds "Ohm's law").
export async function searchTitles(q: string): Promise<Array<TitleSuggestion>> {
  const key = q.trim().replaceAll(/\s+/g, ' ').toLowerCase()
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) { return hit.rows }
  const rows = await fetchTitles(q.trim())
  searchCache.delete(key)
  searchCache.set(key, { at: Date.now(), rows })
  const oldest = searchCache.keys().next().value
  if (searchCache.size > SEARCH_CACHE_MAX && oldest !== undefined) { searchCache.delete(oldest) }
  return rows
}

async function fetchTitles(q: string): Promise<Array<TitleSuggestion>> {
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
  if (res.status === 429) {
    const seconds = Number(res.headers.get('Retry-After'))
    throw new WikipediaRateLimitError(Number.isFinite(seconds) && seconds > 0 ? seconds : null)
  }
  if (!res.ok) { throw new Error(`Wikipedia search returned ${res.status}`) }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Wikipedia action API response (formatversion=2); query is optional and read with ?? defaults
  const body = (await res.json()) as {
    query?: { pages: Array<{ title: string; index: number; description?: string }> }
  }
  const pages = (body.query?.pages ?? []).sort((a, b) => a.index - b.index)
  const seen = new Set<string>()
  return pages
    .filter((p) => !seen.has(p.title) && seen.add(p.title))
    .map((p) => ({ title: p.title, description: p.description ?? null }))
}

// Where each title leads after following Wikipedia redirects. Titles in and out
// use spaces ("Displacement (vector)" -> "Displacement (geometry)"). Answers are
// stored in the redirects table, so each title is asked about once. Wikipedia's
// action API takes up to 50 titles per request.
export async function resolveRedirects(titles: Array<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(titles)]
  const out = new Map<string, string>()
  for (let i = 0; i < wanted.length; i += 500) {
    const rows = db.select().from(redirects).where(inArray(redirects.fromTitle, wanted.slice(i, i + 500))).all()
    for (const r of rows) { out.set(r.fromTitle, r.toTitle) }
  }
  const missing = wanted.filter((t) => !out.has(t))
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      redirects: '1',
      titles: batch.join('|'),
    })
    const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) { throw new Error(`Wikipedia redirect lookup returned ${res.status}`) }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Wikipedia action API response (formatversion=2); every field is optional and read with ?? defaults
    const body = (await res.json()) as {
      query?: { normalized?: Array<{ from: string; to: string }>; redirects?: Array<{ from: string; to: string }> }
    }
    const step = new Map<string, string>()
    for (const n of body.query?.normalized ?? []) { step.set(n.from, n.to) }
    for (const r of body.query?.redirects ?? []) { step.set(r.from, r.to) }
    const resolvedAt = new Date().toISOString()
    for (const from of batch) {
      let to = from
      for (let hops = 0; hops < 5; hops++) {
        const next = step.get(to)
        if (next === undefined) { break }
        to = next
      }
      out.set(from, to)
      db.insert(redirects)
        .values({ fromTitle: from, toTitle: to, resolvedAt })
        .onConflictDoUpdate({ target: redirects.fromTitle, set: { toTitle: to, resolvedAt } })
        .run()
    }
  }
  return out
}
