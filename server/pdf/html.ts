import type { PdfBlock, PdfCallout, PdfInline, PdfSection, PdfSectionRole, StructuredParsedPdf } from '../../shared/pdfTypes.ts'
import type { Paragraph } from '../articleText.ts'
import { ROOT_SECTION_ID } from './ids.ts'

/** What `articleParagraphs` calls the section of a block outside every heading. */
const ROOT_LABEL = 'Introduction'
const READER_ROLES: ReadonlySet<PdfSectionRole> = new Set(['body', 'appendix', 'glossary'])
const MIN_PARAGRAPH_CHARS = 20

/** The heading text a reader sees for a section, which is also its heading block's text. */
export function pdfSectionLabel(section: PdfSection): string {
  if (section.id === ROOT_SECTION_ID) { return ROOT_LABEL }
  return section.number === null ? section.title : `${section.number} ${section.title}`
}

/** Whether a block is a judge paragraph, length aside. Only these render as `<p>` or `<li>`. */
function isReaderBlock(block: PdfBlock, section: PdfSection, callouts: ReadonlyMap<string, PdfCallout>): boolean {
  const kindOk = block.kind === 'paragraph' || block.kind === 'list_item' || (block.kind === 'equation' && block.fidelity === 'latex')
  return (
    kindOk &&
    READER_ROLES.has(section.role) &&
    !(block.calloutId !== null && callouts.get(block.calloutId)?.kind === 'exercise') &&
    !block.flags.includes('garbled_text')
  )
}

function lookups(sections: ReadonlyArray<PdfSection>, callouts: ReadonlyArray<PdfCallout>) {
  return {
    sectionById: new Map(sections.map((s) => [s.id, s])),
    calloutById: new Map(callouts.map((c) => [c.id, c])),
  }
}

/**
 * Projects blocks into the `Paragraph`s a judge Source holds: paragraphs, list items, and LaTeX
 * equations of at least 20 characters in body, appendix, and glossary sections, outside exercise
 * callouts and garbled text. `articleParagraphs(pdfArticleHtml(parsed))` returns the same list.
 */
export function pdfParagraphs(
  blocks: ReadonlyArray<PdfBlock>,
  sections: ReadonlyArray<PdfSection>,
  callouts: ReadonlyArray<PdfCallout> = [],
): Array<Paragraph> {
  const { sectionById, calloutById } = lookups(sections, callouts)
  return blocks.flatMap((block) => {
    const section = sectionById.get(block.sectionId)
    if (!section || !isReaderBlock(block, section, calloutById) || block.text.length < MIN_PARAGRAPH_CHARS) { return [] }
    return [{ id: block.id, section: pdfSectionLabel(section), text: block.text }]
  })
}

/**
 * Reader HTML: nested `<section>`s with `<h2..h6>`, `<p id>` and flat `<li id data-depth>` for
 * judge paragraphs, `<math data-latex>` for formulas, and `<div id data-kind>` (or `<table>`,
 * `<pre>`) for every other block, so `articleParagraphs` reads exactly `pdfParagraphs`. Every
 * string is escaped here; the result is not passed through the web-page sanitizer, which would
 * renumber its IDs.
 */
export function pdfArticleHtml(parsed: StructuredParsedPdf, opts: { sectionId?: string } = {}): string {
  const { sectionById, calloutById } = lookups(parsed.sections, parsed.callouts)
  const children = new Map<string, Array<PdfSection>>()
  for (const section of parsed.sections) {
    if (section.parentId !== null) { children.set(section.parentId, [...(children.get(section.parentId) ?? []), section]) }
  }
  const renderBlocks = (blocks: ReadonlyArray<PdfBlock>) => blocksHtml(blocks, (b) => {
    const section = sectionById.get(b.sectionId)
    return section !== undefined && isReaderBlock(b, section, calloutById)
  })

  const renderSection = (section: PdfSection): string => {
    const parts: Array<string> = []
    const kids = children.get(section.id) ?? []
    let run: Array<PdfBlock> = []
    const flush = () => {
      if (run.length) { parts.push(renderBlocks(run)) }
      run = []
    }
    for (let i = section.blockStart, k = 0; i < section.blockEnd;) {
      const kid = kids[k]
      if (kid?.blockStart === i) {
        flush()
        parts.push(renderSection(kid))
        i = kid.blockEnd
        k++
        continue
      }
      if (parsed.blocks[i].id !== section.headingBlockId) { run.push(parsed.blocks[i]) }
      i++
    }
    flush()
    if (section.id === ROOT_SECTION_ID) { return parts.join('\n') }
    const tag = `h${Math.min(6, section.level + 1)}`
    const id = section.headingBlockId === null ? '' : ` id="${section.headingBlockId}"`
    return `<section data-section-id="${section.id}"><${tag}${id}>${escapeText(pdfSectionLabel(section))}</${tag}>\n${parts.join('\n')}</section>`
  }

  const top = opts.sectionId === undefined ? parsed.sections[0] : sectionById.get(opts.sectionId)
  return top ? renderSection(top) : ''
}

/** The blocks that start on `page`, flat, as `pdfArticleHtml` renders them. */
export function pdfPageHtml(parsed: StructuredParsedPdf, page: number): string {
  const { sectionById, calloutById } = lookups(parsed.sections, parsed.callouts)
  const blocks = parsed.blocks.filter((b) => b.pageStart === page && b.kind !== 'heading')
  return blocksHtml(blocks, (b) => {
    const section = sectionById.get(b.sectionId)
    return section !== undefined && isReaderBlock(b, section, calloutById)
  })
}

function blocksHtml(blocks: ReadonlyArray<PdfBlock>, isReader: (b: PdfBlock) => boolean): string {
  // Consecutive reader list items of one kind share a list; every other block closes it.
  const out: Array<{ tag: 'ol' | 'ul' | null; html: string }> = []
  for (const block of blocks) {
    const reader = isReader(block)
    if (block.kind === 'list_item' && reader) {
      const tag = block.ordered ? 'ol' : 'ul'
      const item = `<li id="${block.id}" data-depth="${block.depth}">${inlineHtml(block.text, block.inline)}</li>`
      const last = out.at(-1)
      if (last?.tag === tag) { last.html += item }
      else { out.push({ tag, html: item }) }
      continue
    }
    out.push({ tag: null, html: blockHtml(block, reader) })
  }
  return out.map(({ tag, html }) => (tag ? `<${tag}>${html}</${tag}>` : html)).join('\n')
}

function blockHtml(block: PdfBlock, reader: boolean): string {
  if (reader) { return `<p id="${block.id}">${inlineHtml(block.text, block.inline)}</p>` }
  if (block.kind === 'table' && block.rows) {
    const rows = block.rows.map((row, r) => {
      const cell = r < block.headerRows ? 'th' : 'td'
      return `<tr>${row.map((text) => `<${cell}>${escapeText(text)}</${cell}>`).join('')}</tr>`
    })
    return `<table id="${block.id}"><tbody>${rows.join('')}</tbody></table>`
  }
  if (block.kind === 'code') { return `<pre id="${block.id}"><code>${escapeText(block.raw)}</code></pre>` }
  return `<div id="${block.id}" data-kind="${block.kind}">${inlineHtml(block.text, block.inline)}</div>`
}

/** `text` escaped, with each LaTeX math span as `<math data-latex>`; `articleParagraphs` prints it back as the same text. */
function inlineHtml(text: string, inline: ReadonlyArray<PdfInline>): string {
  let html = ''
  let at = 0
  for (const span of inline) {
    if (span.kind !== 'math' || span.latex === null || span.start < at) { continue }
    html += escapeText(text.slice(at, span.start))
    const display = span.display ? ' display="block"' : ''
    html += `<math${display} data-latex="${escapeAttr(span.latex)}">${escapeText(span.latex)}</math>`
    at = span.end
  }
  return html + escapeText(text.slice(at))
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeAttr(text: string): string {
  return escapeText(text).replaceAll('"', '&quot;')
}
