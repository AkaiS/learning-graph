const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'ref'])

const WIKIPEDIA_HOSTS = new Set(['en.wikipedia.org', 'en.m.wikipedia.org'])

const WIKIPEDIA_NAMESPACES = new Set([
  'special',
  'file',
  'talk',
  'user',
  'user talk',
  'wikipedia',
  'help',
  'category',
  'template',
  'portal',
  'draft',
  'module',
  'mediawiki',
])

export function parseWebUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new Error('Enter a full web address that starts with http:// or https://')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http:// and https:// addresses can be saved')
  }
  return url
}

/** A parsed http(s) URL with no `user:pass@`. Only `toSafeWebUrl` makes one, so a raw string cannot reach the `web_sources.url` column. */
export type SafeWebUrl = string & { readonly __brand: 'SafeWebUrl' }

export function toSafeWebUrl(raw: string): SafeWebUrl {
  const url = parseWebUrl(raw)
  url.username = ''
  url.password = ''
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one place a SafeWebUrl is minted, after the credentials are cleared above
  return url.toString() as SafeWebUrl
}

/** `pdf://sha256/<hex>`: the `web_sources.url` of an uploaded PDF. Only `toSafePdfUrl` makes one. */
export type SafePdfUrl = string & { readonly __brand: 'SafePdfUrl' }

/** What the `web_sources.url` column holds. */
export type SafeSourceUrl = SafeWebUrl | SafePdfUrl

export function toSafePdfUrl(hash: string): SafePdfUrl {
  if (!/^[a-f0-9]{64}$/.test(hash)) { throw new TypeError(`Not a sha256 hex hash: ${JSON.stringify(hash)}`) }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one place a SafePdfUrl is minted, after the hash is checked above
  return `pdf://sha256/${hash}` as SafePdfUrl
}

/**
 * The key that identifies one Web Source: lowercase scheme and host, no fragment or
 * credentials, no tracking parameters, sorted query, and no trailing slash except on "/".
 */
export function normalizeUrl(raw: string): string {
  const url = parseWebUrl(raw)
  url.hash = ''
  url.username = ''
  url.password = ''
  const kept = [...url.searchParams].filter(([key]) => !key.toLowerCase().startsWith('utm_') && !TRACKING_PARAMS.has(key.toLowerCase()))
  kept.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)))
  url.search = new URLSearchParams(kept).toString()
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) { url.pathname = url.pathname.replace(/\/+$/, '') || '/' }
  return url.toString()
}

/** The article title of an English Wikipedia article URL, or null for any other URL. */
export function extractWikipediaTitle(raw: string): string | null {
  let url: URL
  try {
    url = parseWebUrl(raw)
  } catch {
    return null
  }
  if (!WIKIPEDIA_HOSTS.has(url.hostname.toLowerCase())) { return null }
  const encoded = url.pathname.startsWith('/wiki/')
    ? url.pathname.slice('/wiki/'.length)
    : url.pathname === '/w/index.php'
      ? (url.searchParams.get('title') ?? '')
      : ''
  let title: string
  try {
    title = decodeURIComponent(encoded).replaceAll('_', ' ').trim()
  } catch {
    return null
  }
  if (!title) { return null }
  const colon = title.indexOf(':')
  if (colon > 0 && WIKIPEDIA_NAMESPACES.has(title.slice(0, colon).toLowerCase())) { return null }
  return title
}
