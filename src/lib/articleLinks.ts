export type ArticleLink =
  | { kind: 'article'; title: string; fragment: string | undefined }
  | { kind: 'anchor'; id: string }
  | { kind: 'external'; url: string }

export function parseArticleLink(href: string): ArticleLink | null {
  // Images link to their File: page, which is not an article the reader can show.
  if (href.startsWith('./File:')) { return { kind: 'external', url: `https://en.wikipedia.org/wiki/${href.slice(2)}` } }
  if (href.startsWith('./')) {
    const [path, fragment] = href.slice(2).split('#')
    return { kind: 'article', title: decodeURIComponent(path).replaceAll('_', ' '), fragment }
  }
  if (href.startsWith('#')) { return { kind: 'anchor', id: href.slice(1) } }
  if (href) { return { kind: 'external', url: href.startsWith('//') ? `https:${href}` : href } }
  return null
}
