import { createHash } from 'node:crypto'
import { Readability } from '@mozilla/readability'
import createDOMPurify from 'dompurify'
import { JSDOM } from 'jsdom'
import { normalize } from '../shared/articleText.ts'

export interface WebArticle {
  title: string
  siteName: string | null
  byline: string | null
  html: string
  contentHash: string
}

export class NoArticleError extends Error {}

// Wrapper elements are unwrapped after sanitizing, so only their blocks reach the output.
const WRAPPERS = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER'])
const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'DL', 'BLOCKQUOTE', 'PRE', 'TABLE', 'FIGURE', 'HR'])
const ALLOWED_TAGS = [
  ...[...WRAPPERS, ...BLOCKS].map((t) => t.toLowerCase()),
  'li', 'dt', 'dd', 'figcaption', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'abbr', 'b', 'br', 'cite', 'code', 'del', 'em', 'i', 'img', 'ins', 'kbd', 'mark', 'q', 's', 'small', 'span',
  'strong', 'sub', 'sup', 'time', 'u',
]
const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'datetime']
const URL_ATTRS = ['href', 'src']

/**
 * Turns one web page into a Web Source body that the Wikipedia reader code can read:
 * the main article only, sanitized, each heading starting a `<section>`, and every
 * paragraph and leaf list item numbered `id="lgp-<n>"`.
 */
export function extractWebArticle(pageHtml: string, pageUrl: string, fallbackTitle?: string): WebArticle {
  const { window } = new JSDOM(pageHtml, { url: pageUrl })
  const pageTitle = window.document.title
  const parsed = new Readability(window.document).parse()
  if (!parsed?.content) { throw new NoArticleError('No readable article was found on this page') }

  const purify = createDOMPurify(window)
  const clean = purify.sanitize(parsed.content, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })

  const doc = window.document
  for (const el of clean.querySelectorAll('[href], [src]')) {
    for (const attr of URL_ATTRS) {
      const value = el.getAttribute(attr)
      if (value === null) { continue }
      const absolute = httpUrl(value, pageUrl)
      if (absolute) { el.setAttribute(attr, absolute) }
      else { el.removeAttribute(attr) }
    }
  }

  const root = doc.createElement('div')
  let section: Element | null = null
  for (const block of blocksOf(clean, doc)) {
    if (/^H[1-6]$/.test(block.tagName)) {
      section = doc.createElement('section')
      section.append(block.tagName === 'H1' ? renamed(block, 'h2', doc) : block)
      root.append(section)
    } else {
      const parent = section ?? root
      parent.append(block)
    }
  }

  let n = 0
  for (const el of root.querySelectorAll('p, li')) {
    const leafItem = el.tagName === 'LI' && !el.querySelector('ul, ol, p')
    if (el.tagName === 'P' || leafItem) { el.setAttribute('id', `lgp-${++n}`) }
  }

  const html = root.innerHTML
  const title = normalize(parsed.title ?? '') || normalize(fallbackTitle ?? '') || normalize(pageTitle) || new URL(pageUrl).hostname
  window.close()
  return {
    title,
    siteName: normalize(parsed.siteName ?? '') || null,
    byline: normalize(parsed.byline ?? '') || null,
    html,
    contentHash: createHash('sha256').update(html).digest('hex'),
  }
}

function httpUrl(value: string, base: string): string | null {
  try {
    const url = new URL(value, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function renamed(el: Element, tag: string, doc: Document): Element {
  const out = doc.createElement(tag)
  out.append(...el.childNodes)
  return out
}

const isElement = (n: Node): n is Element => n.nodeType === 1

// Flattens wrapper elements into a list of blocks. Inline runs between blocks become paragraphs.
function blocksOf(container: ParentNode, doc: Document): Array<Element> {
  const out: Array<Element> = []
  let run: Array<Node> = []
  const flush = () => {
    if (run.some((n) => (n.textContent ?? '').trim() || (isElement(n) && n.tagName === 'IMG'))) {
      const p = doc.createElement('p')
      p.append(...run)
      out.push(p)
    }
    run = []
  }
  // A copy: appending a child to a new paragraph removes it from the live childNodes list.
  for (const child of Array.from(container.childNodes)) {
    if (isElement(child)) {
      const el = child
      if (WRAPPERS.has(el.tagName)) {
        flush()
        out.push(...blocksOf(el, doc))
        continue
      }
      if (BLOCKS.has(el.tagName)) {
        flush()
        out.push(el)
        continue
      }
      run.push(el)
    } else if (child.nodeType === 3) {
      run.push(child)
    }
  }
  flush()
  return out
}
