import { NodeType, parse } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import {
  formatMath,
  isDisplayMathElement,
  normalize,
  parseMathDataMw,
  SKIPPED_SECTIONS,
} from '../shared/articleText.ts'

export { normalize, SKIPPED_SECTIONS }

// The readable text of a cached Parsoid article, one entry per paragraph or
// list item. The judge reads these and must quote from them; the id is the
// element's Parsoid id, which the reader can scroll to.
export interface Paragraph {
  id: string
  section: string
  text: string
}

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
  if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') { return '' }
  if (node.classList.contains('reference') && node.tagName === 'SUP') { return '' }
  if (node.classList.contains('mw-ref')) { return '' }
  if (node.tagName === 'MATH') {
    const latex = mathSource(node)
    if (latex) { return formatMath(latex, isDisplayMath(node)) }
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
  return parseMathDataMw(holder?.getAttribute('data-mw'))
}

export function isDisplayMath(el: HTMLElement): boolean {
  return isDisplayMathElement(el)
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
