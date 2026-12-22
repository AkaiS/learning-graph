import type { SourcePassage } from '@/api'
import { isElement } from '@/lib/utils'
import { findTextRange } from '../../../shared/textRange'

const VERIFIED_ATTR = 'data-lg-verified'

const hasHighlights = () => 'highlights' in CSS

function paragraph(root: HTMLElement, paragraphId: string | undefined): HTMLElement | null {
  return paragraphId ? root.querySelector<HTMLElement>(`[id="${CSS.escape(paragraphId)}"]`) : null
}

function locate(root: HTMLElement, quote: string, para: HTMLElement | null): Range | null {
  for (const scope of para ? [para, root] : [root]) {
    const range = findTextRange(scope, quote, () => document.createRange())
    if (range) { return range }
  }
  return null
}

export function showPassage(root: HTMLElement, { quote, paragraphId }: { quote: string; paragraphId?: string }): boolean {
  const para = paragraph(root, paragraphId)
  const range = locate(root, quote, para)
  if (range) {
    if (hasHighlights()) {
      const highlight = new Highlight(range)
      highlight.priority = 1
      CSS.highlights.set('lg-passage', highlight)
    }
    const el = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
    el?.scrollIntoView({ block: 'center' })
    return true
  }
  para?.scrollIntoView({ block: 'center' })
  return !!para
}

export function clearPassageHighlight() {
  if (hasHighlights()) { CSS.highlights.delete('lg-passage') }
}

/**
 * Paints every verified Source Passage under `root` and marks its paragraph with
 * data-lg-verified, which index.css draws as a green bar (and a tint where ::highlight
 * is unsupported). Returns how many passages were found in the page.
 */
export function setVerifiedHighlights(root: HTMLElement, passages: Array<Pick<SourcePassage, 'quote' | 'paragraphId'>>): number {
  clearVerifiedHighlights(root)
  const ranges: Array<Range> = []
  let found = 0
  for (const { quote, paragraphId } of passages) {
    const para = paragraph(root, paragraphId)
    const range = locate(root, quote, para)
    if (range) { ranges.push(range) }
    elementToMark(para, range)?.setAttribute(VERIFIED_ATTR, 'true')
    if (range || para) { found++ }
  }
  if (hasHighlights() && ranges.length > 0) { CSS.highlights.set('lg-verified', new Highlight(...ranges)) }
  return found
}

export function clearVerifiedHighlights(root: HTMLElement | null) {
  if (hasHighlights()) { CSS.highlights.delete('lg-verified') }
  root?.querySelectorAll(`[${VERIFIED_ATTR}]`).forEach((el) => el.removeAttribute(VERIFIED_ATTR))
}

function isContainerBlock(el: Element): boolean {
  return el.matches('section, div, dl, table, tbody, thead, tfoot, ul, ol')
}

function elementToMark(para: Element | null, range: Range | null): Element | null {
  if (!range || (para && !isContainerBlock(para))) { return para }
  const start = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
  const block = para?.matches('table, tbody, thead, tfoot') ? 'tr' : 'p, li, blockquote, dd, td, th'
  return start?.closest(block) ?? para
}
