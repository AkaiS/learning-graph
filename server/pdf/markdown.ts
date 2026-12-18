import { normalize } from '../../shared/articleText.ts'
import { escapeHtml } from './assemble.ts'

/**
 * Converts the Markdown that OCR sidecars such as MinerU return into HTML for
 * `sanitizeAndStructureHtml`: headings, paragraphs, flat lists, fenced code, inline
 * code/bold/italic, and `$...$` / `$$...$$` math as `<math data-latex>`. Lines that start
 * with a block HTML tag (MinerU writes tables as `<table>`) pass through for the sanitizer
 * until that tag closes.
 * Images are dropped, because their paths point into the sidecar's temporary folder.
 */
export function markdownToHtml(markdown: string): string {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const out: Array<string> = []
  // Kept in one object: TypeScript does not see the flush closures reset these between loop steps.
  const open: OpenBlocks = { paragraph: [], list: null }

  const flushParagraph = () => {
    if (open.paragraph.length) { out.push(`<p>${inline(open.paragraph.join(' '))}</p>`) }
    open.paragraph = []
  }
  const flushList = () => {
    const { list } = open
    if (list) { out.push(`<${list.tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`) }
    open.list = null
  }
  const flush = () => {
    flushParagraph()
    flushList()
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    const fence = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fence) {
      flush()
      const code: Array<string> = []
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) { code.push(lines[i]) }
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    const display = trimmed.startsWith('$$') ? displayMath(lines, i) : null
    if (display) {
      flush()
      out.push(`<p>${display.html}</p>`)
      i = display.lastLine
      continue
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed)
    if (heading) {
      flush()
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`)
      continue
    }

    if (!trimmed || IMAGE_LINE.test(trimmed)) {
      flush()
      continue
    }

    const item = /^[-*+]\s+(.*)$/.exec(trimmed) ?? /^\d+[.)]\s+(.*)$/.exec(trimmed)
    if (item) {
      flushParagraph()
      const tag = /^\d/.test(trimmed) ? 'ol' : 'ul'
      if (open.list?.tag !== tag) { flushList() }
      open.list ??= { tag, items: [] }
      open.list.items.push(item[1])
      continue
    }

    const tag = /^<\/?([a-zA-Z][\w-]*)(?=[\s>/]|$)/.exec(trimmed)?.[1].toLowerCase()
    if (tag && HTML_BLOCKS.has(tag)) {
      flush()
      const raw = [line]
      let depth = tagDepth(line, tag)
      for (; depth > 0 && i + 1 < lines.length && lines[i + 1].trim(); i++) {
        raw.push(lines[i + 1])
        depth += tagDepth(lines[i + 1], tag)
      }
      out.push(raw.join('\n'))
      continue
    }

    if (open.list && /^\s/.test(line)) {
      open.list.items[open.list.items.length - 1] += ` ${trimmed}`
      continue
    }
    flushList()
    open.paragraph.push(trimmed)
  }
  flush()
  return out.join('\n')
}

interface OpenBlocks {
  paragraph: Array<string>
  list: { tag: 'ul' | 'ol'; items: Array<string> } | null
}

const IMAGE_LINE = /^!\[[^\]]*\]\([^)]*\)$/
/** Block tags MinerU writes, such as tables. A line starting with any other `<word>`, such as `<MASK>`, is text. */
const HTML_BLOCKS = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'figure', 'figcaption', 'div', 'section', 'blockquote',
  'pre', 'ul', 'ol', 'li', 'dl', 'hr', 'details', 'summary', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
])

/** Opening minus closing `tag`s on one line; `hr` never opens a block. */
function tagDepth(line: string, tag: string): number {
  if (tag === 'hr') { return 0 }
  const count = (pattern: string) => line.match(new RegExp(pattern, 'gi'))?.length ?? 0
  return count(`<${tag}(?=[\\s>/])`) - count(`</${tag}\\s*>`)
}

/**
 * A `$$` display formula starting on `lines[start]`: on that line alone, where text after the
 * closing `$$` stays in the same paragraph, or across lines up to the closing `$$`. LaTeX allows
 * no blank line inside math, so a blank line or the end of the input first means the `$$` is text.
 */
function displayMath(lines: Array<string>, start: number): { html: string; lastLine: number } | null {
  const first = lines[start].trim()
  if (first.indexOf('$$', 2) !== -1) { return { html: inline(first), lastLine: start } }
  const body = [first.slice(2)]
  for (let i = start + 1; i < lines.length && lines[i].trim(); i++) {
    const close = lines[i].indexOf('$$')
    if (close === -1) {
      body.push(lines[i])
      continue
    }
    body.push(lines[i].slice(0, close))
    return { html: mathHtml(body.join('\n'), true) + inline(lines[i].slice(close + 2).trimEnd()), lastLine: i }
  }
  return null
}

const INLINE = /`([^`]+)`|(?<!\\)\$\$(.+?)\$\$|(?<![\\$])\$(?=\S)((?:\\\$|[^$\n])*?[^\s\\])\$(?!\d)/g

function inline(text: string): string {
  const source = text.replaceAll(/!\[[^\]]*\]\([^)]*\)/g, '')
  let html = ''
  let last = 0
  for (const match of source.matchAll(INLINE)) {
    html += emphasis(source.slice(last, match.index))
    const [, code, display, math] = match
    html += code === undefined ? mathHtml(display ?? math, display !== undefined) : `<code>${escapeHtml(code)}</code>`
    last = match.index + match[0].length
  }
  return html + emphasis(source.slice(last))
}

function emphasis(text: string): string {
  return escapeHtml(text.replaceAll(String.raw`\$`, '$'))
    .replaceAll(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, '<strong>$1</strong>')
    .replaceAll(/\*(?=\S)(.+?)(?<=\S)\*/g, '<em>$1</em>')
    .replaceAll(/(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)/g, '<em>$1</em>')
}

function mathHtml(tex: string, display: boolean): string {
  const latex = normalize(tex)
  return `<math${display ? ' display="block"' : ''} data-latex="${escapeHtml(latex).replaceAll('"', '&quot;')}">${escapeHtml(latex)}</math>`
}
