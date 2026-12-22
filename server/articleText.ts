import { parse } from 'node-html-parser'
import type { HTMLElement } from 'node-html-parser'
import { normalize, SKIPPED_SECTIONS } from '../shared/articleText.ts'
import { conceptTableRows } from './articleTable.ts'
import type { LabelledText } from './articleTable.ts'
import { elementText, nearestId, ownTextRuns, sectionTitle, SKIPPED_BOXES, SKIPPED_CONTAINERS } from './elementText.ts'

export { normalize, SKIPPED_SECTIONS }
export { elementText, sectionTitle, SKIPPED_CONTAINERS }

/**
 * One quotable unit of an article: a paragraph, a list item, a definition (`<dd>`), or a
 * table row. `text` is found, whitespace collapsed, inside the page element `id` names.
 * `labelled` is set when a prompt prints more than `text`: the term a definition belongs to,
 * or a row's cells with their column headers. Its texts joined by a space give `text`.
 */
export interface Paragraph {
  id: string
  section: string
  text: string
  labelled?: Array<LabelledText>
  caption?: string
}

export const PARAGRAPH_ELEMENTS = 'p[id], li[id], dd[id], tr[id], dl[id], table[id]'

const MIN_TEXT_CHARS = 20
const CELL_SEPARATOR = ' | '

export function articleParagraphs(html: string): Array<Paragraph> {
  // The parser's default list also has <pre>, whose markup a table cell's text would then include.
  const root = parse(html, { blockTextElements: { script: true, noscript: true, style: true } })
  const out: Array<Paragraph> = []
  for (const el of root.querySelectorAll('p, li, dd, table')) {
    const section = sectionTitle(el)
    if (SKIPPED_SECTIONS.has(section.toLowerCase())) { continue }
    if (el.tagName === 'TABLE') {
      for (const row of conceptTableRows(el)) { out.push({ ...row, section }) }
      continue
    }
    // Templates write <dd>, and the paragraphs and lists inside it, without an id; the reader
    // then searches the nearest ancestor that has one.
    const id = el.tagName === 'DD' || el.parentNode.closest('dd') ? nearestId(el) : el.getAttribute('id')
    if (!id || el.closest(SKIPPED_CONTAINERS)) { continue }
    if (el.tagName === 'LI' && el.querySelector('ul, ol')) { continue }
    const term = definedTerm(el)
    for (const text of ownTextRuns(el)) {
      if (text.length < MIN_TEXT_CHARS) { continue }
      out.push(term ? { id, section, text, labelled: [{ label: `${term}: `, text }] } : { id, section, text })
    }
  }
  return out
}

// The <dt> terms that the definition around `el` belongs to. Wikitext that interrupts a
// definition list leaves the terms at the end of one <dl> and the <dd> in the next.
function definedTerm(el: HTMLElement): string {
  const terms: Array<string> = []
  let sawTerm = false
  let at: HTMLElement | null | undefined = el.closest('dd')
  while (at) {
    const before: HTMLElement | null = at.previousElementSibling
    if (before) { at = before }
    else {
      const list = previousListEndingInTerm(at.parentNode)
      if (!list || sawTerm) { break }
      at = list.lastElementChild
    }
    if (at?.tagName === 'DT') {
      sawTerm = true
      terms.unshift(...termText(at))
    }
    else if (sawTerm) { break }
  }
  return terms.join(' / ')
}

function termText(dt: HTMLElement): Array<string> {
  const runs = ownTextRuns(dt)
  if (runs.length > 0) { return runs }
  const text = elementText(dt)
  return text ? [text] : []
}

function previousListEndingInTerm(list: HTMLElement): HTMLElement | null {
  let at = list.previousElementSibling
  while (at && (!elementText(at) || at.closest(SKIPPED_BOXES))) { at = at.previousElementSibling }
  return at?.tagName === 'DL' && at.lastElementChild?.tagName === 'DT' ? at : null
}

export function promptText(p: Pick<Paragraph, 'text' | 'labelled'>): string {
  return p.labelled ? p.labelled.map((part) => part.label + part.text).join(CELL_SEPARATOR) : p.text
}

export function captionLine(p: Paragraph): string {
  return p.caption ? `Table: ${p.caption}\n` : ''
}

/** How many characters a prompt spends on `p`. */
export function promptChars(p: Paragraph): number {
  return captionLine(p).length + promptText(p).length
}

export interface VerbatimQuote {
  quote: string
  id: string
}

export function verbatimQuote(p: Paragraph, quote: string): VerbatimQuote | null {
  if (p.text.includes(quote)) { return { quote, id: p.id } }
  if (!p.labelled) { return null }
  const shown = promptText(p)
  for (let start = shown.indexOf(quote); start >= 0; start = shown.indexOf(quote, start + 1)) {
    const found = ownTextInPromptRange(p.labelled, p.text, start, start + quote.length)
    if (found) { return { quote: found.quote, id: found.id ?? p.id } }
  }
  return null
}

function ownTextInPromptRange(labelled: Array<LabelledText>, text: string, start: number, end: number) {
  let shownAt = 0
  let textAt = 0
  let from = -1
  let to = -1
  const parts: Array<LabelledText> = []
  for (const part of labelled) {
    shownAt += part.label.length
    const first = Math.max(start, shownAt)
    const last = Math.min(end, shownAt + part.text.length)
    if (first < last) {
      if (from < 0) { from = textAt + first - shownAt }
      to = textAt + last - shownAt
      parts.push(part)
    }
    shownAt += part.text.length + CELL_SEPARATOR.length
    if (part.text) { textAt += part.text.length + 1 }
  }
  const quote = from < 0 ? '' : normalize(text.slice(from, to))
  return quote ? { quote, id: parts.length === 1 ? parts[0].id : undefined } : null
}
