import { NodeType } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import {
  formatMath,
  IMAGE_TEXT_CELLS,
  isDisplayMathElement,
  isHiddenStyle,
  LINE_START_TAGS,
  normalize,
  parseMathDataLatex,
  parseMathDataMw,
  REMOVED_CLASSES,
  REMOVED_ROLE,
  REMOVED_SELECTORS,
} from '../shared/articleText.ts'

const UNREAD_BOX_CLASSES = ['infobox', 'hatnote', 'reflist', 'mw-references-wrap']

export const SKIPPED_BOXES = ['figure', ...UNREAD_BOX_CLASSES.map((c) => `.${c}`), ...REMOVED_SELECTORS].join(', ')
export const SKIPPED_CONTAINERS = `table, ${SKIPPED_BOXES}`

function isRemoved(el: HTMLElement): boolean {
  return el.getAttribute('role') === REMOVED_ROLE || REMOVED_CLASSES.some((classes) => classes.every((c) => hasClass(el, c)))
}

const LINE_STARTS = new Set(LINE_START_TAGS)

const NESTED_BLOCKS = new Set(['P', 'UL', 'OL', 'DL', 'TABLE', 'FIGURE'])

function isText(node: Node): node is TextNode {
  return node.nodeType === NodeType.TEXT_NODE
}

export function isElement(node: Node): node is HTMLElement {
  return node.nodeType === NodeType.ELEMENT_NODE
}

// classList is wrong for an element whose data-mw value holds `class="…"` of its own, as a
// citation's does: node-html-parser then reports that inner class.
export function hasClass(el: HTMLElement, name: string): boolean {
  return (el.getAttribute('class') ?? '').split(/\s+/).includes(name)
}

function isNestedBlock(el: HTMLElement): boolean {
  return NESTED_BLOCKS.has(el.tagName) || UNREAD_BOX_CLASSES.some((c) => hasClass(el, c))
}

export function elementText(el: HTMLElement): string {
  const runs = ['']
  collect(el, runs, false)
  return normalize(runs[0])
}

/**
 * The text of `el` without its nested blocks, cut where a nested block stands. Each run is
 * one unbroken stretch of the element's text in the page, so a quote from a run can be
 * found inside the element.
 */
export function ownTextRuns(el: HTMLElement): Array<string> {
  const runs = ['']
  for (const child of el.childNodes) { collect(child, runs, true) }
  return runs.flatMap((run) => normalize(run) || [])
}

function tableCellImageText(img: HTMLElement): string {
  return img.closest(IMAGE_TEXT_CELLS) ? img.getAttribute('alt') ?? '' : ''
}

function collect(node: Node, runs: Array<string>, cutAtBlocks: boolean): void {
  if (isText(node)) {
    runs[runs.length - 1] += node.text
    return
  }
  if (!isElement(node)) { return }
  if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') { return }
  if (node.tagName === 'SUP' && hasClass(node, 'reference')) { return }
  if (hasClass(node, 'mw-ref')) { return }
  if (isRemoved(node) || isHiddenStyle(node.getAttribute('style'))) { return }
  if (node.tagName === 'IMG') {
    runs[runs.length - 1] += tableCellImageText(node)
    return
  }
  if (cutAtBlocks && isNestedBlock(node)) {
    runs.push('')
    return
  }
  if (node.tagName === 'MATH') {
    const latex = mathSource(node)
    runs[runs.length - 1] += latex ? formatMath(latex, isDisplayMathElement(node)) : node.textContent
    return
  }
  if (LINE_STARTS.has(node.tagName)) { runs[runs.length - 1] += ' ' }
  for (const child of node.childNodes) { collect(child, runs, cutAtBlocks) }
}

// Parsed PDFs store a formula's LaTeX in data-latex. Parsoid stores it in data-mw, and for a
// formula written inside a template, data-mw is on a wrapper element that shares the formula's about id.
function mathSource(el: HTMLElement): string | null {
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

export function nearestId(el: HTMLElement): string | null {
  for (let at: HTMLElement | null = el; at; at = at.parentNode) {
    const id = at.getAttribute('id')
    if (id) { return id }
  }
  return null
}
