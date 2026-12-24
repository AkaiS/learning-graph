import { normalize } from '../shared/articleText.ts'

/** One non-empty text node of a page, with its whitespace collapsed. */
export interface TextRun {
  node: Text
  text: string
}

const INLINE = new Set(
  ['A', 'ABBR', 'B', 'BUTTON', 'CITE', 'CODE', 'DFN', 'EM', 'I', 'LABEL', 'MARK', 'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U'],
)
const PROSE_WORDS = 12

export function textRuns(root: Node): Array<TextRun> {
  const runs: Array<TextRun> = []
  const visit = (node: Node) => {
    if (isText(node)) {
      const text = normalize(node.data)
      if (text) { runs.push({ node, text }) }
      return
    }
    if (isElement(node) && node.matches('script, style, noscript, template, svg')) { return }
    node.childNodes.forEach(visit)
  }
  visit(root)
  return runs
}

const isText = (node: Node): node is Text => node.nodeType === 3
const isElement = (node: Node): node is Element => node.nodeType === 1

export const isWithin = (run: TextRun, selector: string): boolean => Boolean(run.node.parentElement?.closest(selector))

export function* ancestorsOf(run: TextRun): Generator<Element> {
  for (let el = run.node.parentElement; el && el.tagName !== 'HTML'; el = el.parentElement) { yield el }
}

export function blockOf(run: TextRun): Element | null {
  for (const el of ancestorsOf(run)) {
    if (!INLINE.has(el.tagName)) { return el }
  }
  return null
}

export const isProse = (text: string): boolean => text.split(' ').length >= PROSE_WORDS

export function holdsProse(el: Element): boolean {
  const paragraphs = [...el.querySelectorAll('p, li')].map((block) => normalize(block.textContent ?? ''))
  return [...paragraphs, ...textRuns(el).map((run) => run.text)].some(isProse)
}

/** The runs as one string: runs of one block join as the page wrote them, and blocks are separated by a space. */
export function joinRuns(runs: Array<TextRun>): string {
  let out = ''
  runs.forEach((run, i) => {
    out += i > 0 && blockOf(runs[i - 1]) !== blockOf(run) ? ` ${run.node.data}` : run.node.data
  })
  return normalize(out)
}

export function removeRuns(runs: Array<TextRun>) {
  for (const { node } of runs) { node.remove() }
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with'])

/** "ANATOMY OF THE SHOULDER" as "Anatomy of the Shoulder". Text that is not all capitals stays as it is. */
export function titleCased(text: string): string {
  if (text !== text.toUpperCase() || !/\p{Lu}{2}/u.test(text)) { return text }
  const words = text.toLowerCase().split(' ')
  return words
    .map((word, i) =>
      i > 0 && i < words.length - 1 && SMALL_WORDS.has(word) ? word : word.replaceAll(/(^|[-/(“"])(\p{Ll})/gu, (_, before: string, letter: string) => before + letter.toUpperCase()),
    )
    .join(' ')
}
