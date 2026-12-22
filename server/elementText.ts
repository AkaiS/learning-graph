import { NodeType } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import {
  formatMath,
  isDisplayMathElement,
  isHiddenStyle,
  LINE_START_TAGS,
  normalize,
  parseMathDataMw,
  IMAGE_TEXT_CELLS,
  REMOVED_SELECTORS,
} from '../shared/articleText.ts'

// Boxes the reader shows but articleParagraphs reads no paragraph from.
const SKIPPED_CLASSES = ['infobox', 'hatnote', 'reflist', 'mw-references-wrap']

export const SKIPPED_BOXES = ['figure', ...SKIPPED_CLASSES.map((c) => `.${c}`), ...REMOVED_SELECTORS].join(', ')
export const SKIPPED_CONTAINERS = `table, ${SKIPPED_BOXES}`

// REMOVED_SELECTORS as tests on an element. Each selector is a list of classes (`.a.b`) or one
// `[attribute="value"]`. Classes are read with hasClass, which a citation's data-mw cannot fool.
const REMOVED: ReadonlyArray<(el: HTMLElement) => boolean> = REMOVED_SELECTORS.map((selector) => {
  const attr = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector)
  if (attr) { return (el) => el.getAttribute(attr[1]) === attr[2] }
  const classes = selector.split('.').slice(1)
  if (!selector.startsWith('.') || classes.some((c) => !/^[\w-]+$/.test(c))) {
    throw new Error(`elementText cannot match the removed selector ${selector}`)
  }
  return (el) => classes.every((c) => hasClass(el, c))
})

/** True for page furniture the reader removes, whose text no paragraph holds. */
function isRemoved(el: HTMLElement): boolean {
  return REMOVED.some((test) => test(el))
}

// Elements that start a new line in the page. shared/textRange.ts reads the same list.
const LINE_STARTS = new Set(LINE_START_TAGS)

// Blocks that articleParagraphs reads as units of their own, or skips.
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
  return NESTED_BLOCKS.has(el.tagName) || SKIPPED_CLASSES.some((c) => hasClass(el, c))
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
  // An image in a table cell, such as a check mark, stands for its alt text. Elsewhere a
  // caption beside the image already says what its alt text says.
  if (node.tagName === 'IMG') {
    if (node.closest(IMAGE_TEXT_CELLS)) { runs[runs.length - 1] += node.getAttribute('alt') ?? '' }
    return
  }
  if (cutAtBlocks && isNestedBlock(node)) {
    runs.push('')
    return
  }
  if (node.tagName === 'MATH') {
    const latex = mathSource(node)
    runs[runs.length - 1] += latex ? formatMath(latex, isDisplayMath(node)) : node.textContent
    return
  }
  if (LINE_STARTS.has(node.tagName)) { runs[runs.length - 1] += ' ' }
  for (const child of node.childNodes) { collect(child, runs, cutAtBlocks) }
}

// Parsoid stores each formula's LaTeX in data-mw. For a formula written inside a
// template, data-mw is on a wrapper element that shares the formula's about id.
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

/** The id the reader can look an element up by: its own, or its nearest ancestor's. */
export function nearestId(el: HTMLElement): string | null {
  for (let at: HTMLElement | null = el; at; at = at.parentNode) {
    const id = at.getAttribute?.('id')
    if (id) { return id }
  }
  return null
}
