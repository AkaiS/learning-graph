import { NodeType, parse } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import {
  formatMath,
  isDisplayMathElement,
  normalize,
  parseMathDataLatex,
  parseMathDataMw,
  SKIPPED_SECTIONS,
} from '../shared/articleText.ts'

export { normalize, SKIPPED_SECTIONS }

export interface Paragraph {
  id: string
  section: string
  text: string
}

export const SKIPPED_CONTAINERS = 'table, figure, .navbox, .infobox, .sidebar, .hatnote, .reflist, .mw-references-wrap, .metadata'

export function articleParagraphs(html: string): Array<Paragraph> {
  const root = parse(html)
  const out: Array<Paragraph> = []
  for (const el of root.querySelectorAll('p, li')) {
    const id = el.getAttribute('id')
    if (!id || el.closest(SKIPPED_CONTAINERS)) { continue }
    if (el.tagName === 'LI' && el.querySelector('ul, ol')) { continue }
    const section = sectionTitle(el)
    if (SKIPPED_SECTIONS.has(section.toLowerCase())) { continue }
    const text = elementText(el)
    if (text.length < 20) { continue }
    out.push({ id, section, text })
  }
  return out
}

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

// Parsed PDFs store a formula's LaTeX in data-latex. Parsoid stores it in data-mw, and for a
// formula written inside a template, data-mw is on a wrapper element that shares the formula's about id.
export function mathSource(el: HTMLElement): string | null {
  const latex = parseMathDataLatex(el.getAttribute('data-latex'))
  if (latex) { return latex }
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
