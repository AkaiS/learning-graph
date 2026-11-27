import { NodeType, parse } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'

// The readable text of a cached Parsoid article, one entry per paragraph or
// list item. The judge reads these and must quote from them; the id is the
// element's Parsoid id, which the reader can scroll to.
export interface Paragraph {
  id: string
  section: string
  text: string
}

// Sections that list sources rather than state facts. Same list the reader folds.
export const SKIPPED_SECTIONS = new Set([
  'notes',
  'references',
  'citations',
  'sources',
  'bibliography',
  'further reading',
  'external links',
  'footnotes',
  'works cited',
  'see also',
])

// Containers whose text is not running prose.
export const SKIPPED_CONTAINERS = 'table, figure, .navbox, .infobox, .sidebar, .hatnote, .reflist, .mw-references-wrap, .metadata'

export function articleParagraphs(html: string): Array<Paragraph> {
  const root = parse(html)
  const out: Array<Paragraph> = []
  for (const el of root.querySelectorAll('p, li')) {
    const id = el.getAttribute('id')
    if (!id || el.closest(SKIPPED_CONTAINERS)) { continue }
    // A list item that holds a nested list is covered by its own items.
    if (el.tagName === 'LI' && el.querySelector('ul, ol')) { continue }
    const section = sectionTitle(el)
    if (SKIPPED_SECTIONS.has(section.toLowerCase())) { continue }
    const text = elementText(el)
    if (text.length < 20) { continue }
    out.push({ id, section, text })
  }
  return out
}

// Text as a reader sees it, minus citation markers like "[1]". Whitespace collapsed.
// Math becomes its LaTeX source: \( ... \) inline, \[ ... \] for display math.
// The reader (src/components/ReaderPane.tsx, findText) builds the same text
// from the rendered page, so quotes can be found again there.
export function elementText(el: HTMLElement): string {
  return normalize(textOf(el))
}

function isText(node: Node): node is TextNode {
  return node.nodeType === NodeType.TEXT_NODE
}

function isElement(node: Node): node is HTMLElement {
  return node.nodeType === NodeType.ELEMENT_NODE
}

function textOf(node: Node): string {
  if (isText(node)) { return node.text }
  if (!isElement(node)) { return '' }
  if (node.classList.contains('reference') && node.tagName === 'SUP') { return '' }
  if (node.classList.contains('mw-ref')) { return '' }
  if (node.tagName === 'MATH') {
    const latex = mathSource(node)
    if (latex) { return isDisplayMath(node) ? ` \\[${latex}\\] ` : `\\(${latex}\\)` }
    return node.textContent
  }
  return node.childNodes.map(textOf).join('')
}

// Parsoid stores each formula's LaTeX in data-mw. For a formula written inside a
// template, data-mw is on a wrapper element that shares the formula's about id.
// src/lib/cleanArticle.ts reads it the same way.
export function mathSource(el: HTMLElement): string | null {
  let holder: HTMLElement | null = el
  const about = el.getAttribute('about')
  if (!el.hasAttribute('data-mw') && about) {
    let root: HTMLElement = el
    while (root.parentNode) { root = root.parentNode }
    holder = root.querySelector(`[about="${about}"][data-mw]`)
  }
  try {
    const data: unknown = JSON.parse(holder?.getAttribute('data-mw') ?? '')
    const body = typeof data === 'object' && data !== null && 'name' in data && data.name === 'math' && 'body' in data ? data.body : null
    const src = typeof body === 'object' && body !== null && 'extsrc' in body ? body.extsrc : null
    return typeof src === 'string' && src.trim() ? normalize(src) : null
  } catch {
    return null
  }
}

export function isDisplayMath(el: HTMLElement): boolean {
  return el.getAttribute('display') === 'block' || el.classList.contains('mwe-math-element-block')
}

export function normalize(s: string): string {
  return s.replaceAll(/\s+/g, ' ').trim()
}

export function sectionTitle(el: HTMLElement): string {
  let section = el.closest('section')
  while (section) {
    const heading = section.childNodes.find(
      (n): n is HTMLElement => isElement(n) && /^H[2-6]$/.test(n.tagName),
    )
    if (heading) { return normalize(heading.textContent) }
    section = section.parentNode?.closest('section') ?? null
  }
  return 'Introduction'
}
