// Runs inside the web page in the tab: reads it, and paints the quotes that correct Notes cite.
// It uses the same quote finder as the Learning Graph reader.
import { findTextRange } from '../../shared/textRange.ts'
import { shadowRootOf, snapshotPage } from './pageSnapshot.ts'
import type { PageSnapshot } from './pageSnapshot.ts'

export interface HighlightResult {
  found: number
  total: number
}

export interface PageAgent {
  snapshot: () => Promise<PageSnapshot | null>
  highlight: (quotes: Array<string>) => HighlightResult
  clear: () => void
}

declare global {
  // Set by page-agent.js in the extension's isolated world.
  var __lgPageAgent: PageAgent | undefined
}

const HIGHLIGHT = 'lg-verified'
const MARK = 'data-lg-verified'
const STYLE_ID = 'lg-page-agent-style'
const STYLE = `
::highlight(${HIGHLIGHT}) { background-color: rgb(187 247 208 / 0.9); color: inherit; }
[${MARK}="true"] { box-shadow: -3px 0 0 0 rgb(22 163 74); }
`
const BLOCKS = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, td, pre, figcaption'

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE

/** The document and every shadow root in it, outermost first. */
function rootsOf(doc: Document): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [doc]
  for (const root of roots) {
    for (const el of root.querySelectorAll('*')) {
      const shadow = shadowRootOf(el)
      if (shadow) { roots.push(shadow) }
    }
  }
  return roots
}

// The article first, so a quote repeated in a sidebar or script data is found in the text.
function scopesOf(root: Document | ShadowRoot): Array<Element> {
  const found = [root.querySelector('article'), root.querySelector('main, [role="main"]'), ...('body' in root ? [root.body] : root.children)]
  return [...new Set(found.filter((el) => el !== null))]
}

function blockOf(range: Range): Element | null {
  const node = range.startContainer
  const el = isElement(node) ? node : node.parentElement
  return el?.closest(BLOCKS) ?? el
}

function locate(roots: Array<Document | ShadowRoot>, quote: string): { range: Range; root: Document | ShadowRoot } | null {
  for (const root of roots) {
    for (const scope of scopesOf(root)) {
      const range = findTextRange(scope, quote, () => document.createRange())
      if (range) { return { range, root } }
    }
  }
  return null
}

function addStyle(root: Document | ShadowRoot) {
  if (root.getElementById(STYLE_ID)) { return }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE
  ;('head' in root ? root.head : root).append(style)
}

function clear() {
  CSS.highlights.delete(HIGHLIGHT)
  for (const root of rootsOf(document)) {
    root.getElementById(STYLE_ID)?.remove()
    for (const el of root.querySelectorAll(`[${MARK}]`)) { el.removeAttribute(MARK) }
  }
}

/** Paints each quote found on the page, scrolls to the first, and says how many were found. */
function highlight(quotes: Array<string>): HighlightResult {
  clear()
  const roots = rootsOf(document)
  const ranges: Array<Range> = []
  for (const quote of quotes) {
    const located = locate(roots, quote)
    if (!located) { continue }
    addStyle(located.root)
    ranges.push(located.range)
    blockOf(located.range)?.setAttribute(MARK, 'true')
  }
  if (ranges.length > 0) {
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
    blockOf(ranges[0])?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  return { found: ranges.length, total: quotes.length }
}

export const pageAgent: PageAgent = { snapshot: snapshotPage, highlight, clear }
