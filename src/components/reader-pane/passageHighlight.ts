import { formatMath, normalize } from '../../../shared/articleText'

export function isElement(node: EventTarget | null): node is Element {
  return node !== null && 'nodeType' in node && node.nodeType === Node.ELEMENT_NODE
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE
}

export function showPassage(root: HTMLElement, { quote, paragraphId }: { quote: string; paragraphId?: string }): boolean {
  const scopes: Array<HTMLElement> = []
  const para = paragraphId ? root.querySelector<HTMLElement>(`[id="${CSS.escape(paragraphId)}"]`) : null
  if (para) { scopes.push(para) }
  scopes.push(root)
  const wanted = normalize(quote)
  for (const scope of scopes) {
    const range = findText(scope, wanted)
    if (!range) { continue }
    if ('highlights' in CSS) { CSS.highlights.set('lg-passage', new Highlight(range)) }
    const el = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
    el?.scrollIntoView({ block: 'center' })
    return true
  }
  para?.scrollIntoView({ block: 'center' })
  return !!para
}

export function clearPassageHighlight() {
  if ('highlights' in CSS) { CSS.highlights.delete('lg-passage') }
}

function findText(scope: HTMLElement, wanted: string): Range | null {
  if (!wanted) { return null }
  let text = ''
  const map: Array<{ node: Text; offset: number } | { element: Element }> = []
  const push = (ch: string, at: (typeof map)[number]) => {
    const space = /\s/.test(ch)
    if (space && (text.length === 0 || text.endsWith(' '))) { return }
    text += space ? ' ' : ch
    map.push(at)
  }
  const visit = (node: Node) => {
    if (isText(node)) {
      for (let i = 0; i < node.data.length; i++) { push(node.data[i], { node, offset: i }) }
      return
    }
    if (!isElement(node) || node.matches('sup.reference, .mw-ref')) { return }
    if (node.matches('.lg-math')) {
      const latex = node.getAttribute('data-latex') ?? ''
      const token = formatMath(latex, Boolean(node.getAttribute('data-display')))
      for (const ch of token) { push(ch, { element: node }) }
      return
    }
    node.childNodes.forEach(visit)
  }
  visit(scope)

  const start = text.indexOf(wanted)
  if (start < 0) { return null }
  const first = map[start]
  const last = map[start + wanted.length - 1]
  const range = document.createRange()
  if ('element' in first) { range.setStartBefore(first.element) }
  else { range.setStart(first.node, first.offset) }
  if ('element' in last) { range.setEndAfter(last.element) }
  else { range.setEnd(last.node, last.offset + 1) }
  return range
}
