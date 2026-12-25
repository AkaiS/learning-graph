import { formatMath, IMAGE_TEXT_CELLS, isHiddenStyle, LINE_START_TAGS, normalize } from './articleText.ts'

export { normalize }

const LINE_STARTS = LINE_START_TAGS.join(', ')
const TEXT_IMAGES = IMAGE_TEXT_CELLS.split(', ').map((cell) => `${cell} img`).join(', ')
const ELEMENT_NODE = 1
const TEXT_NODE = 3

export interface DomNodeLike {
  readonly nodeType: number
  readonly childNodes: ArrayLike<DomNodeLike>
}

interface DomTextLike extends DomNodeLike {
  readonly data: string
}

interface DomElementLike extends DomNodeLike {
  matches(selectors: string): boolean
  getAttribute(name: string): string | null
}

export interface RangeLike {
  setStart(node: DomNodeLike, offset: number): void
  setEnd(node: DomNodeLike, offset: number): void
  setStartBefore(node: DomNodeLike): void
  setEndAfter(node: DomNodeLike): void
}

function isText(node: DomNodeLike): node is DomTextLike {
  return node.nodeType === TEXT_NODE
}

function isElement(node: DomNodeLike): node is DomElementLike {
  return node.nodeType === ELEMENT_NODE
}

type Point = { node: DomNodeLike; offset: number } | { element: DomNodeLike }

/**
 * The range of `quote` inside `scope`, matched after collapsing whitespace. Citation markers
 * and elements that show no text are skipped, an image in a table cell matches its alt text, and a
 * rendered formula matches the LaTeX token the judge quoted for it.
 */
export function findTextRange<R extends RangeLike>(scope: DomNodeLike, quote: string, createRange: () => R): R | null {
  const wanted = normalize(quote)
  if (!wanted) { return null }
  let text = ''
  const map: Array<Point> = []
  const push = (ch: string, at: Point) => {
    const space = /\s/.test(ch)
    if (space && (text.length === 0 || text.endsWith(' '))) { return }
    text += space ? ' ' : ch
    map.push(at)
  }
  const visit = (node: DomNodeLike) => {
    if (isText(node)) {
      for (let i = 0; i < node.data.length; i++) { push(node.data[i], { node, offset: i }) }
      return
    }
    if (!isElement(node) || node.matches('sup.reference, .mw-ref, script, style, noscript') || isHiddenStyle(node.getAttribute('style'))) { return }
    if (node.matches(LINE_STARTS)) { push(' ', { element: node }) }
    if (node.matches('img')) {
      if (node.matches(TEXT_IMAGES)) { for (const ch of node.getAttribute('alt') ?? '') { push(ch, { element: node }) } }
      return
    }
    if (node.matches('.lg-math')) {
      const token = formatMath(node.getAttribute('data-latex') ?? '', Boolean(node.getAttribute('data-display')))
      for (const ch of token) { push(ch, { element: node }) }
      return
    }
    for (let i = 0; i < node.childNodes.length; i++) { visit(node.childNodes[i]) }
  }
  visit(scope)

  const start = text.indexOf(wanted)
  if (start < 0) { return null }
  const first = map[start]
  const last = map[start + wanted.length - 1]
  const range = createRange()
  if ('element' in first) { range.setStartBefore(first.element) }
  else { range.setStart(first.node, first.offset) }
  if ('element' in last) { range.setEndAfter(last.element) }
  else { range.setEnd(last.node, last.offset + 1) }
  return range
}
