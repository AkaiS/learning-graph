import { normalize, SKIPPED_SECTIONS } from '../../shared/articleText.ts'
import type {
  PdfBlock,
  PdfBlockFlag,
  PdfCallout,
  PdfCalloutKind,
  PdfDocument,
  PdfMathFidelity,
  PdfPage,
  PdfParserProvenance,
  PdfQuality,
  PdfRegion,
  PdfSection,
  PdfSectionRole,
  PdfWarning,
  PdfWarningCode,
  StructuredParsedPdf,
} from '../../shared/pdfTypes.ts'
import { buildVocabulary, joinPieces } from './dehyphenate.ts'
import type { TextPiece } from './dehyphenate.ts'
import { blockIdFor, calloutIdFor, createIdDeduper, pdfMatchKey, ROOT_SECTION_ID, sectionIdFor } from './ids.ts'

/** Bumped on any change that alters a structured parse of the same bytes. */
export const PDF_PARSER_VERSION = '1.2.0'

/** What a parser knows about a block before its text is joined and its IDs are assigned. */
export type PendingSpec =
  | { kind: 'heading'; level: number }
  | { kind: 'paragraph' }
  | { kind: 'list_item'; marker: string | null; ordered: boolean; depth: number }
  | { kind: 'equation'; latex: string | null; fidelity: PdfMathFidelity; label: string | null }
  | { kind: 'table'; rows: Array<Array<string>> | null; headerRows: number }
  | { kind: 'figure' }
  | { kind: 'caption'; label: string | null }
  | { kind: 'code'; raw: string }
  | { kind: 'footnote'; marker: string }

export type PendingBlock = PendingSpec & {
  /** In reading order. Empty only for a figure or an image-only equation, which use `region`. */
  pieces: Array<TextPiece>
  region?: PdfRegion
  flags: Array<PdfBlockFlag>
}

export interface StructuredInput {
  parser: PdfParserProvenance
  document: Omit<PdfDocument, 'outlineSource'>
  /** The parsed pages, in order. A page range parse lists only the pages in its range. */
  pages: Array<PdfPage>
  blocks: Array<PendingBlock>
}

/**
 * Joins each block's pieces (N3, N4), builds the section tree from headings (N14), finds
 * callouts (N12), assigns content-derived IDs (contract section 4.1), and derives quality and
 * warnings from pages and blocks alone (I10).
 */
export function buildStructuredPdf(input: StructuredInput): StructuredParsedPdf {
  const vocabulary = buildVocabulary(input.blocks.map((b) => b.pieces.map((p) => p.text)))
  const drafts = input.blocks.flatMap((pending) => draftBlock(pending, vocabulary))
  const { sections, sectionOf, headings } = buildSections(drafts, input.document.title, input.pages)

  const blockIds = createIdDeduper()
  const kindCounts = new Map<string, number>()
  const blocks = drafts.map((draft, ord): PdfBlock => {
    const sectionId = sectionOf[ord]
    const counter = `${sectionId}\u0000${draft.kind}`
    const ordinal = kindCounts.get(counter) ?? 0
    kindCounts.set(counter, ordinal + 1)
    const id = blockIds(blockIdFor(sectionId, draft.kind, pdfMatchKey(draft.text, draft.inline), ordinal))
    return { ...draft, id, ord, sectionId, calloutId: null }
  })
  for (const [section, ord] of headings) { section.headingBlockId = blocks[ord].id }
  linkCaptions(blocks)
  const callouts = findCallouts(blocks)

  const outlineSource = sections.length > 1 ? 'detected_headings' : 'none'
  return {
    schemaVersion: 1,
    parser: input.parser,
    document: { ...input.document, outlineSource },
    pages: input.pages,
    sections,
    callouts,
    blocks,
    warnings: warningsOf(input.pages, blocks),
    quality: qualityOf(input.pages, blocks),
  }
}

type Draft = PdfBlock extends infer B ? (B extends PdfBlock ? Omit<B, 'id' | 'ord' | 'sectionId' | 'calloutId'> : never) : never

function draftBlock(pending: PendingBlock, vocabulary: ReturnType<typeof buildVocabulary>): Array<Draft> {
  const pieces = pending.pieces.filter((p) => p.text !== '')
  const joined = joinPieces(pieces, vocabulary)
  const regions = pending.region ? [pending.region] : regionsOf(pieces)
  if (regions.length === 0) { return [] }
  const garbled: Array<PdfBlockFlag> = garbledRatio(joined.text) > 0.1 ? ['garbled_text'] : []
  const flags = [...new Set([...pending.flags, ...joined.flags, ...garbled])].toSorted()
  const base = {
    pageStart: Math.min(...regions.map((r) => r.page)),
    pageEnd: Math.max(...regions.map((r) => r.page)),
    regions,
    text: joined.text,
    lines: joined.lines,
    inline: joined.inline,
    flags,
  }
  switch (pending.kind) {
    case 'heading': {
      if (!base.text) { return [] }
      const numbered = /^(\d+(?:\.\d+)*) (\S.*)$/u.exec(base.text)
      const level = Math.min(6, Math.max(1, pending.level))
      return [{ ...base, kind: 'heading', level, number: numbered?.[1] ?? null, title: numbered?.[2] ?? base.text }]
    }
    case 'paragraph':
      return base.text ? [{ ...base, kind: 'paragraph' }] : []
    case 'list_item':
      return base.text ? [{ ...base, kind: 'list_item', marker: pending.marker, ordered: pending.ordered, depth: pending.depth }] : []
    case 'equation':
      return [{ ...base, kind: 'equation', latex: pending.latex, latexOrigin: pending.latex === null ? null : 'reconstructed', fidelity: pending.fidelity, label: pending.label }]
    case 'table':
      return [{ ...base, lines: [], kind: 'table', rows: pending.rows, headerRows: pending.headerRows }]
    case 'figure':
      return [{ ...base, lines: [], text: '', inline: [], kind: 'figure' }]
    case 'caption':
      return base.text ? [{ ...base, kind: 'caption', label: pending.label, targetBlockId: null }] : []
    case 'code':
      return [{ ...base, kind: 'code', raw: pending.raw }]
    case 'footnote':
      return base.text ? [{ ...base, kind: 'footnote', marker: pending.marker }] : []
  }
}

/** One region per page and column: the union of its pieces. A piece wholly above the one before it starts the next column. */
function regionsOf(pieces: ReadonlyArray<TextPiece>): Array<PdfRegion> {
  const regions: Array<PdfRegion> = []
  pieces.forEach(({ page, bbox }, i) => {
    const last = regions.at(-1)
    const nextColumn = i > 0 && bbox[3] <= pieces[i - 1].bbox[1]
    if (last?.page === page && !nextColumn) {
      last.bbox = [Math.min(last.bbox[0], bbox[0]), Math.min(last.bbox[1], bbox[1]), Math.max(last.bbox[2], bbox[2]), Math.max(last.bbox[3], bbox[3])]
    } else {
      regions.push({ page, bbox: [...bbox] })
    }
  })
  return regions
}

/**
 * "Exercises", "Practice Problems", "Chapter 3 Problems", "Problems and Exercises", "Problems 2.1",
 * "Problem Set 4", but not a topic like "Problems with Classical Mechanics".
 */
const EXERCISES =
  /^(?:(?:chapter|section|unit) [\d.]+ )?(?:(?:review|practice|end-of-chapter|end of chapter|additional|supplementary) )?(?:exercises|problems)(?: and (?:exercises|problems))?(?: for (?:chapter|section)\b.*| ?[\d:–—-].*)?$|^(?:problem sets?|homework|review questions)\b/

const SECTION_ROLES: Array<[PdfSectionRole, RegExp]> = [
  ['toc', /^(?:table of )?contents$/],
  ['front_matter', /^(?:preface|foreword|prologue|dedication|acknowledg(?:e)?ments?|about the authors?|copyright)$/],
  ['index', /^(?:subject |author )?index$/],
  ['glossary', /^glossary\b/],
  ['exercises', EXERCISES],
  ['appendix', /^appendi(?:x|ces)\b/],
]

/** N14: a role from the title, else the parent's role when it is not `body`. */
export function sectionRole(title: string, parentRole: PdfSectionRole): PdfSectionRole {
  const key = normalize(title).toLowerCase()
  if (SKIPPED_SECTIONS.has(key)) { return 'references' }
  return SECTION_ROLES.find(([, pattern]) => pattern.test(key))?.[0] ?? parentRole
}

interface SectionTree {
  /** Preorder. `headingBlockId` stays null until block IDs exist. */
  sections: Array<PdfSection>
  /** The deepest section of each block, by ord. */
  sectionOf: Array<string>
  /** Each non-root section and the ord of its heading block. */
  headings: Array<[PdfSection, number]>
}

function buildSections(drafts: ReadonlyArray<Draft>, title: string, pages: ReadonlyArray<PdfPage>): SectionTree {
  const firstPage = pages[0]?.page ?? 1
  const root: PdfSection = {
    id: ROOT_SECTION_ID,
    parentId: null,
    level: 0,
    number: null,
    title,
    role: 'body',
    source: 'root',
    headingBlockId: null,
    pageStart: firstPage,
    pageEnd: pages.at(-1)?.page ?? firstPage,
    blockStart: 0,
    blockEnd: drafts.length,
  }
  const sections = [root]
  const sectionIds = createIdDeduper()
  const stack = [root]
  const sectionOf: Array<string> = []
  const headings: Array<[PdfSection, number]> = []
  const close = (end: number) => {
    const section = stack.pop()
    if (section) { section.blockEnd = end }
  }
  drafts.forEach((draft, i) => {
    if (draft.kind === 'heading') {
      while (stack.length > 1 && (stack.at(-1)?.level ?? 0) >= draft.level) { close(i) }
      const parent = stack.at(-1) ?? root
      const section: PdfSection = {
        id: sectionIds(sectionIdFor(parent.id, pdfMatchKey(draft.text, draft.inline))),
        parentId: parent.id,
        level: draft.level,
        number: draft.number,
        title: draft.title,
        role: sectionRole(draft.title, parent.role),
        source: 'detected_heading',
        headingBlockId: null,
        pageStart: draft.pageStart,
        pageEnd: draft.pageEnd,
        blockStart: i,
        blockEnd: drafts.length,
      }
      sections.push(section)
      headings.push([section, i])
      stack.push(section)
    }
    sectionOf.push((stack.at(-1) ?? root).id)
  })
  while (stack.length > 1) { close(drafts.length) }
  for (const section of sections.slice(1)) {
    const spanned = drafts.slice(section.blockStart, section.blockEnd)
    section.pageStart = Math.min(...spanned.map((d) => d.pageStart))
    section.pageEnd = Math.max(...spanned.map((d) => d.pageEnd))
  }
  return { sections, sectionOf, headings }
}

/** A caption names the figure or table right before it (other captions in between allowed). */
function linkCaptions(blocks: Array<PdfBlock>): void {
  blocks.forEach((block, i) => {
    if (block.kind !== 'caption') { return }
    let j = i - 1
    while (j >= 0 && blocks[j].kind === 'caption') { j-- }
    const target = blocks[j]
    if (target && (target.kind === 'figure' || target.kind === 'table') && target.sectionId === block.sectionId) { block.targetBlockId = target.id }
  })
}

const CALLOUT = /^(Example|Definition|Theorem|Lemma|Corollary|Proposition|Proof|Note|Remark|Warning|Caution|Exercise|Problem|Summary)(?:\s+(\d+(?:\.\d+)*[a-z]?)\b|(?=[.:(]))/u
const CALLOUT_KINDS = new Map<string, PdfCalloutKind>([
  ['Example', 'example'],
  ['Definition', 'definition'],
  ['Theorem', 'theorem'],
  ['Lemma', 'theorem'],
  ['Corollary', 'theorem'],
  ['Proposition', 'theorem'],
  ['Proof', 'proof'],
  ['Note', 'note'],
  ['Remark', 'note'],
  ['Warning', 'warning'],
  ['Caution', 'warning'],
  ['Exercise', 'exercise'],
  ['Problem', 'exercise'],
  ['Summary', 'summary'],
])

/**
 * N12 by its text rule only: a paragraph opening with "Example 2.1", "Proof.", or the like is a
 * one-block callout. Boxed, shaded, or ruled callouts need page graphics and are not detected.
 */
function findCallouts(blocks: Array<PdfBlock>): Array<PdfCallout> {
  const ids = createIdDeduper()
  const perSection = new Map<string, number>()
  const callouts: Array<PdfCallout> = []
  for (const block of blocks) {
    if (block.kind !== 'paragraph') { continue }
    const match = CALLOUT.exec(block.text)
    if (!match) { continue }
    const ordinal = perSection.get(block.sectionId) ?? 0
    perSection.set(block.sectionId, ordinal + 1)
    const id = ids(calloutIdFor(block.sectionId, pdfMatchKey(block.text, block.inline), ordinal))
    callouts.push({ id, kind: CALLOUT_KINDS.get(match[1]) ?? 'other', label: match[2] ?? null, title: null, blockStart: block.ord, blockEnd: block.ord + 1, regions: block.regions })
    block.calloutId = id
  }
  return callouts
}

const GARBLED = /[\uFFFD\uE000-\uF8FF]/gu

/** N1: the share of characters that are U+FFFD or private-use. */
function garbledRatio(text: string): number {
  return text ? (text.match(GARBLED)?.length ?? 0) / text.length : 0
}

const WARNING_TEXT: Record<PdfWarningCode, { severity: PdfWarning['severity']; message: string }> = {
  outline_missing: { severity: 'info', message: 'The PDF has no outline; sections come from detected headings.' },
  outline_entries_unresolved: { severity: 'info', message: 'Some outline entries match no heading.' },
  pages_without_text: { severity: 'warn', message: 'Some pages have no text.' },
  partial_page_failure: { severity: 'warn', message: 'Some pages could not be parsed.' },
  ocr_used: { severity: 'info', message: 'Some pages were read with OCR.' },
  low_ocr_confidence: { severity: 'warn', message: 'OCR confidence is low on some pages.' },
  garbled_text: { severity: 'warn', message: 'Some text did not map to readable characters.' },
  reading_order_uncertain: { severity: 'warn', message: 'The reading order of some pages is uncertain.' },
  math_degraded: { severity: 'warn', message: 'Some formulas have no LaTeX.' },
  table_unstructured: { severity: 'info', message: 'Some tables have no recovered grid.' },
  hyphenation_guess: { severity: 'info', message: 'Some line-end hyphens were removed by guess.' },
  unsupported_script: { severity: 'warn', message: 'Some text is in a script the parser does not support.' },
}

const FLAG_WARNINGS: Partial<Record<PdfBlockFlag, PdfWarningCode>> = {
  hyphenation_guess: 'hyphenation_guess',
  reading_order_uncertain: 'reading_order_uncertain',
  math_degraded: 'math_degraded',
  garbled_text: 'garbled_text',
  low_ocr_confidence: 'low_ocr_confidence',
  table_unstructured: 'table_unstructured',
}

function warningsOf(pages: ReadonlyArray<PdfPage>, blocks: ReadonlyArray<PdfBlock>): Array<PdfWarning> {
  const found = new Map<PdfWarningCode, { pages: Set<number>; count: number }>()
  const note = (code: PdfWarningCode, pageNumbers: Array<number>) => {
    const entry = found.get(code) ?? { pages: new Set<number>(), count: 0 }
    for (const p of pageNumbers) { entry.pages.add(p) }
    entry.count++
    found.set(code, entry)
  }
  for (const page of pages) {
    if (page.textSource === 'none') { note('pages_without_text', [page.page]) }
    if (page.textSource === 'failed') { note('partial_page_failure', [page.page]) }
    if (page.textSource === 'ocr') { note('ocr_used', [page.page]) }
  }
  for (const block of blocks) {
    const spanned = Array.from({ length: block.pageEnd - block.pageStart + 1 }, (_, i) => block.pageStart + i)
    for (const flag of block.flags) {
      const code = FLAG_WARNINGS[flag]
      if (code) { note(code, spanned) }
    }
  }
  return [...found]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, { pages: pageSet, count }]) => ({ code, ...WARNING_TEXT[code], pages: pageRanges([...pageSet]), count }))
}

/** Ascending, merged, inclusive [first, last] runs. */
function pageRanges(pageNumbers: Array<number>): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const p of pageNumbers.toSorted((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && p === last[1] + 1) { last[1] = p }
    else { ranges.push([p, p]) }
  }
  return ranges
}

function qualityOf(pages: ReadonlyArray<PdfPage>, blocks: ReadonlyArray<PdfBlock>): PdfQuality {
  const chars = blocks.reduce((n, b) => n + b.text.length, 0)
  const garbled = blocks.reduce((n, b) => n + (b.text.match(GARBLED)?.length ?? 0), 0)
  const math = blocks.flatMap((b) => b.inline.filter((s) => s.kind === 'math'))
  const uncertainPages = new Set(blocks.flatMap((b) => (b.flags.includes('reading_order_uncertain') ? [b.pageStart] : [])))
  const count = (source: PdfPage['textSource']) => pages.filter((p) => p.textSource === source).length
  const quality: Omit<PdfQuality, 'grade'> = {
    pagesTextLayer: count('text_layer'),
    pagesOcr: count('ocr'),
    pagesWithoutText: count('none'),
    pagesFailed: count('failed'),
    garbledCharRatio: chars ? Math.round((garbled / chars) * 10_000) / 10_000 : 0,
    mathSpans: math.length,
    mathSpansWithLatex: math.filter((s) => s.kind === 'math' && s.latex !== null).length,
    hyphenationGuesses: blocks.filter((b) => b.flags.includes('hyphenation_guess')).length,
    uncertainOrderPages: uncertainPages.size,
  }
  const pageCount = Math.max(1, pages.length)
  const poor =
    (quality.pagesWithoutText + quality.pagesFailed) / pageCount > 0.2 ||
    quality.garbledCharRatio > 0.02 ||
    quality.uncertainOrderPages / pageCount > 0.2
  const degraded = warningsOf(pages, blocks).some((w) => w.severity === 'warn')
  return { grade: poor ? 'poor' : degraded ? 'degraded' : 'good', ...quality }
}
