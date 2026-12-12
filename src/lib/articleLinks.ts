export type ArticleLink =
  | { kind: 'article'; title: string; fragment: string | undefined }
  | { kind: 'anchor'; id: string }
  | { kind: 'external'; url: string }

export function parseArticleLink(href: string): ArticleLink | null {
  if (href.startsWith('./')) {
    const [path, fragment] = href.slice(2).split('#')
    return { kind: 'article', title: decodeURIComponent(path).replaceAll('_', ' '), fragment }
  }
  if (href.startsWith('#')) { return { kind: 'anchor', id: href.slice(1) } }
  if (href) { return { kind: 'external', url: href.startsWith('//') ? `https:${href}` : href } }
  return null
}
