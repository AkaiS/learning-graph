import type { Page } from './pages.ts'

/** GitHub rejects a comment over 65,536 characters. */
export const COMMENT_CHARS = 60_000
export const COMMENT_MARKER = '<!-- extraction-comparison -->'
const LINE_CHARS = 400
const CONTEXT_CHARS = 80

export interface PageDiff {
  page: Page
  added: number
  removed: number
  changed: number
  /** Lines of a ```diff block. */
  lines: Array<string>
}

interface Edit {
  sign: '+' | '-'
  text: string
}

const idOf = (text: string) => /^\[([^\]]+)\] /.exec(text)?.[1]

/** Reads a full-context `git diff` of one page's printed text. */
export function pageDiff(page: Page, unified: string): PageDiff {
  const out: PageDiff = { page, added: 0, removed: 0, changed: 0, lines: [] }
  let section = ''
  let shownSection = ''
  let edits: Array<Edit> = []
  const flush = () => {
    if (edits.length === 0) { return }
    if (section !== shownSection) { out.lines.push(`@@ ${section || 'Start of page'} @@`) }
    shownSection = section
    addEdits(out, edits)
    edits = []
  }
  const start = unified.indexOf('\n@@')
  for (const line of start < 0 ? [] : unified.slice(start + 1).split('\n').slice(1)) {
    const text = line.slice(1)
    if (text.startsWith('## ')) {
      flush()
      section = text.slice(3)
      continue
    }
    if ((line[0] === '+' || line[0] === '-') && text.trim()) { edits.push({ sign: line[0], text }) }
    else { flush() }
  }
  flush()
  return out
}

function addEdits(out: PageDiff, edits: Array<Edit>): void {
  const added = edits.filter((e) => e.sign === '+')
  for (const edit of edits) {
    const id = idOf(edit.text)
    if (edit.sign === '-') {
      const at = id ? added.findIndex((e) => idOf(e.text) === id) : -1
      if (at < 0) {
        out.lines.push(`- ${clip(edit.text)}`)
        if (id) { out.removed++ }
        continue
      }
      const [before, after] = aroundChange(edit.text, added[at].text, `[${id}] `.length)
      out.lines.push(`- ${before}`, `+ ${after}`)
      out.changed++
      added.splice(at, 1)
    }
  }
  for (const { text } of added) {
    out.lines.push(`+ ${clip(text)}`)
    if (idOf(text)) { out.added++ }
  }
}

const clip = (text: string) => (text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS)}… (${text.length - LINE_CHARS} more characters)` : text)

/** Both texts cut to the part that differs, with a little of the shared text on each side. */
function aroundChange(before: string, after: string, idChars: number): [string, string] {
  let head = 0
  while (head < before.length && before[head] === after[head]) { head++ }
  let tail = 0
  while (tail < Math.min(before.length, after.length) - head && before.at(-1 - tail) === after.at(-1 - tail)) { tail++ }
  const from = Math.max(idChars, head - CONTEXT_CHARS)
  const cut = (text: string) => {
    const to = Math.min(text.length, text.length - tail + CONTEXT_CHARS)
    return clip(`${text.slice(0, idChars)}${from > idChars ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`)
  }
  return [cut(before), cut(after)]
}

const pageName = (p: Page) => p.title.replaceAll('_', ' ')
const pageLink = (p: Page) => `[${pageName(p)}](https://en.wikipedia.org/w/index.php?oldid=${p.revision})`
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
const lineCount = (d: PageDiff) => d.added + d.removed + d.changed

/** The report as Markdown of at most `maxChars`: a summary table, then one collapsible diff per changed page. */
export function report(diffs: Array<PageDiff>, base: string, maxChars: number, fullReportUrl?: string): string {
  const touched = diffs.filter((d) => d.lines.length > 0).sort((a, b) => lineCount(b) - lineCount(a))
  const intro = `This compares what the note verification agent can read from ${plural(diffs.length, 'Wikipedia page')} before (\`${base.slice(0, 7)}\`) and after this PR. It never blocks a merge.`
  if (touched.length === 0) {
    return `${COMMENT_MARKER}\n## Article extraction: unchanged\n\n${intro}\n`
  }
  const sum = (key: 'added' | 'removed' | 'changed') => touched.reduce((n, d) => n + d[key], 0)
  const unchanged = diffs.length - touched.length
  const top = [
    COMMENT_MARKER,
    `## Article extraction: ${sum('added')} added, ${sum('removed')} removed, ${sum('changed')} changed`,
    '',
    `${intro} One unit is a paragraph, list item, definition or table row.`,
    '',
    '| Page | 🟢 Added | 🔴 Removed | 🟡 Changed |',
    '|---|---:|---:|---:|',
    ...touched.map((d) => `| ${pageLink(d.page)} | ${d.added} | ${d.removed} | ${d.changed} |`),
    ...(unchanged > 0 ? [`| ${plural(unchanged, 'other page')} | 0 | 0 | 0 |`] : []),
    '',
    ...(fullReportUrl ? [`[Full report with every changed line](${fullReportUrl})`, ''] : []),
  ].join('\n')

  // Smallest first, so what a short page does not use goes to the longer ones.
  const blocks = new Map<PageDiff, string>()
  let left = maxChars - top.length
  for (const d of touched.toSorted((a, b) => a.lines.join().length - b.lines.join().length)) {
    const block = pageBlock(d, Math.floor(left / (touched.length - blocks.size)))
    blocks.set(d, block)
    left -= block.length
  }
  return top + touched.map((d) => blocks.get(d)).join('')
}

const cutNote = (n: number) => `# ${plural(n, 'more line')} in the full report\n`

function pageBlock(d: PageDiff, maxChars: number): string {
  const head = `\n<details><summary><b>${pageName(d.page)}</b>: ${d.added} added, ${d.removed} removed, ${d.changed} changed</summary>\n\n\`\`\`\`diff\n`
  const end = '````\n</details>\n'
  let left = maxChars - head.length - end.length - cutNote(d.lines.length).length
  let shown = 0
  while (shown < d.lines.length && d.lines[shown].length + 1 <= left) { left -= d.lines[shown++].length + 1 }
  const body = d.lines.slice(0, shown).map((l) => `${l}\n`).join('')
  return head + body + (shown < d.lines.length ? cutNote(d.lines.length - shown) : '') + end
}
