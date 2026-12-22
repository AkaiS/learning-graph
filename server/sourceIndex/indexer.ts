import { createHash, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { articleParagraphs, normalize, promptChars, promptText } from '../articleText.ts'
import type { Paragraph } from '../articleText.ts'
import type { PdfBlock, StructuredParsedPdf } from '../../shared/pdfTypes.ts'
import { db } from '../db.ts'
import { pdfSectionLabel } from '../pdf/html.ts'
import { ROOT_SECTION_ID } from '../pdf/ids.ts'
import { sourceBlocks, sourceDocs, sourceSections, webSources } from '../schema.ts'
import type { SourceBlockType, SourceDocKind, SourceSectionRole } from '../schema.ts'
import { getArticle } from '../wikipedia.ts'
import { mathTerms, SEARCH_TEXT_VERSION, searchText } from './searchText.ts'

/** A longer block is split into pieces `<blockId>`, `<blockId>~2`, `<blockId>~3`, joined back by one space. */
export const MAX_BLOCK_CHARS = 4000
const MIN_BLOCK_CHARS = 20
const INSERT_CHUNK = 500

export interface ParsedSection {
  key: string
  parentKey: string | null
  title: string
  role?: SourceSectionRole
  pageStart?: number | null
  pageEnd?: number | null
}

export interface ParsedBlock {
  id: string
  sectionKey: string
  type: SourceBlockType
  text: string
  label?: string
  labelled?: Paragraph['labelled']
  caption?: string
  calloutKind?: string | null
  calloutLabel?: string | null
  pageStart?: number | null
  pageEnd?: number | null
}

/** One source as a parser hands it to indexSource: sections in preorder, blocks in reading order. */
export interface ParsedSource {
  kind: SourceDocKind
  refKey: string
  webSourceId: string | null
  title: string
  contentVersion: string
  pageCount: number | null
  sections: Array<ParsedSection>
  blocks: Array<ParsedBlock>
}

interface PreparedBlock extends ParsedBlock {
  blockId: string
  ordinal: number
}

interface LaidOutSection extends ParsedSection {
  ordinal: number
  depth: number
  path: string
  firstBlockOrdinal: number
  lastBlockOrdinal: number
  charCount: number
}

const blockChars = (b: PreparedBlock) => promptChars({ ...b, section: b.sectionKey })

function pack(units: Array<string>, splitLong?: (unit: string) => Array<string>): Array<string> {
  const pieces: Array<string> = []
  let current = ''
  for (const unit of units) {
    for (const part of unit.length > MAX_BLOCK_CHARS && splitLong ? splitLong(unit) : [unit]) {
      if (current && current.length + 1 + part.length > MAX_BLOCK_CHARS) {
        pieces.push(current)
        current = part
      } else {
        current = current ? `${current} ${part}` : part
      }
    }
  }
  if (current) { pieces.push(current) }
  return pieces
}

const byWords = (text: string) => pack(text.split(' '))

/** Pieces of at most MAX_BLOCK_CHARS (a single longer word stays whole) whose `join(' ')` is `normalize(raw)`. */
function splitBlock(type: SourceBlockType, raw: string): Array<string> {
  if (type === 'table') { return pack(raw.split(/\r?\n/u).map(normalize).filter(Boolean), byWords) }
  const text = normalize(raw)
  if (text.length <= MAX_BLOCK_CHARS) { return text ? [text] : [] }
  return pack(text.split(/(?<=[.!?]) /u), byWords)
}

function prepareBlocks(blocks: Array<ParsedBlock>): Array<PreparedBlock> {
  const out: Array<PreparedBlock> = []
  for (const block of blocks) {
    // A labelled block stays whole: its labels name parts of its text.
    const pieces = block.labelled ? [block.text] : splitBlock(block.type, block.text)
    const length = pieces.reduce((n, p) => n + p.length, 0)
    if (length === 0 || (length < MIN_BLOCK_CHARS && block.type !== 'equation' && !block.labelled)) { continue }
    pieces.forEach((text, i) => {
      out.push({ ...block, text, blockId: i === 0 ? block.id : `${block.id}~${i + 1}`, ordinal: out.length })
    })
  }
  return out
}

function layoutSections(sections: Array<ParsedSection>, blocks: Array<PreparedBlock>): Array<LaidOutSection> {
  const byKey = new Map<string, LaidOutSection>()
  const laidOut = sections.map((s, ordinal) => {
    if (byKey.has(s.key)) { throw new Error(`Duplicate section key ${s.key}`) }
    const parent = s.parentKey === null ? null : byKey.get(s.parentKey)
    if (parent === undefined) { throw new Error(`Section ${s.key} comes before its parent ${s.parentKey}`) }
    const row: LaidOutSection = {
      ...s,
      ordinal,
      depth: parent ? parent.depth + 1 : 1,
      path: parent ? `${parent.path} › ${s.title}` : s.title,
      firstBlockOrdinal: Number.POSITIVE_INFINITY,
      lastBlockOrdinal: Number.NEGATIVE_INFINITY,
      charCount: 0,
    }
    byKey.set(s.key, row)
    return row
  })
  for (const b of blocks) {
    const s = byKey.get(b.sectionKey)
    if (!s) { throw new Error(`Block ${b.id} names unknown section ${b.sectionKey}`) }
    s.firstBlockOrdinal = Math.min(s.firstBlockOrdinal, b.ordinal)
    s.lastBlockOrdinal = Math.max(s.lastBlockOrdinal, b.ordinal)
    s.charCount += blockChars(b)
  }
  const ownLast = new Map(laidOut.map((s) => [s.key, s.lastBlockOrdinal]))
  for (const s of laidOut.toReversed()) {
    const parent = s.parentKey === null ? null : byKey.get(s.parentKey)
    if (!parent) { continue }
    parent.firstBlockOrdinal = Math.min(parent.firstBlockOrdinal, s.firstBlockOrdinal)
    parent.lastBlockOrdinal = Math.max(parent.lastBlockOrdinal, s.lastBlockOrdinal)
    parent.charCount += s.charCount
  }
  // An empty section sits right after the last block that comes before it in preorder.
  let lastSeen = -1
  for (const s of laidOut) {
    if (s.lastBlockOrdinal < s.firstBlockOrdinal) {
      s.firstBlockOrdinal = lastSeen + 1
      s.lastBlockOrdinal = lastSeen
    }
    lastSeen = Math.max(lastSeen, ownLast.get(s.key) ?? -1)
  }
  return laidOut
}

function chunks<T>(rows: Array<T>): Array<Array<T>> {
  const out: Array<Array<T>> = []
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) { out.push(rows.slice(i, i + INSERT_CHUNK)) }
  return out
}

/**
 * Writes a source's sections and blocks, which triggers keep in source_blocks_fts. Does nothing
 * when the stored document has this contentVersion and SEARCH_TEXT_VERSION. Otherwise replaces
 * every section and block in one transaction, and throws when a Note still points at a section.
 * Returns the source_docs id.
 */
export function indexSource(parsed: ParsedSource): string {
  return db.transaction((tx) => {
    const existing = tx.select().from(sourceDocs).where(eq(sourceDocs.refKey, parsed.refKey)).get()
    if (existing && existing.contentVersion === parsed.contentVersion && existing.searchVersion === SEARCH_TEXT_VERSION) {
      return existing.id
    }
    const blocks = prepareBlocks(parsed.blocks)
    const sections = layoutSections(parsed.sections, blocks)
    const at = new Date().toISOString()
    const doc = {
      kind: parsed.kind,
      refKey: parsed.refKey,
      webSourceId: parsed.webSourceId,
      title: parsed.title,
      contentVersion: parsed.contentVersion,
      searchVersion: SEARCH_TEXT_VERSION,
      charCount: blocks.reduce((n, b) => n + blockChars(b), 0),
      blockCount: blocks.length,
      pageCount: parsed.pageCount,
      indexedAt: at,
    }
    const docId = existing?.id ?? randomUUID()
    if (existing) {
      tx.delete(sourceSections).where(eq(sourceSections.docId, docId)).run()
      tx.update(sourceDocs).set(doc).where(eq(sourceDocs.id, docId)).run()
    } else {
      tx.insert(sourceDocs).values({ id: docId, ...doc, createdAt: at }).run()
    }

    const inserted = new Map<string, { id: number; path: string }>()
    const sectionRow = (key: string) => {
      const row = inserted.get(key)
      if (!row) { throw new Error(`Section ${key} was not inserted`) }
      return row
    }
    for (const s of sections) {
      const { id } = tx
        .insert(sourceSections)
        .values({
          docId,
          parentId: s.parentKey === null ? null : sectionRow(s.parentKey).id,
          sectionKey: s.key,
          ordinal: s.ordinal,
          depth: s.depth,
          title: s.title,
          path: s.path,
          role: s.role ?? 'body',
          pageStart: s.pageStart ?? null,
          pageEnd: s.pageEnd ?? null,
          firstBlockOrdinal: s.firstBlockOrdinal,
          lastBlockOrdinal: s.lastBlockOrdinal,
          charCount: s.charCount,
        })
        .returning({ id: sourceSections.id })
        .get()
      inserted.set(s.key, { id, path: s.path })
    }
    for (const chunk of chunks(blocks)) {
      tx.insert(sourceBlocks)
        .values(
          chunk.map((b) => ({
            docId,
            sectionId: sectionRow(b.sectionKey).id,
            ordinal: b.ordinal,
            blockId: b.blockId,
            type: b.type,
            calloutKind: b.calloutKind ?? null,
            calloutLabel: b.calloutLabel ?? null,
            label: b.label ?? '',
            text: b.text,
            labelled: b.labelled ?? null,
            caption: b.caption ?? null,
            searchText: searchText(promptText(b), b.label),
            mathTerms: mathTerms(promptText(b)),
            heading: sectionRow(b.sectionKey).path,
            pageStart: b.pageStart ?? null,
            pageEnd: b.pageEnd ?? null,
            charCount: blockChars(b),
          })),
        )
        .run()
    }
    return docId
  })
}

/**
 * Sections and blocks from the paragraphs articleParagraphs() finds, the same ones a judge
 * Source holds. Each run of paragraphs under one heading becomes a top-level section.
 */
function htmlSource(paragraphs: Array<Paragraph>, doc: Omit<ParsedSource, 'sections' | 'blocks'>): ParsedSource {
  const sections: Array<ParsedSection> = []
  const blocks: Array<ParsedBlock> = []
  const uses = new Map<string, number>()
  for (const { id, section, ...printed } of paragraphs) {
    const use = (uses.get(id) ?? 0) + 1
    uses.set(id, use)
    if (sections.at(-1)?.title !== section) {
      sections.push({ key: `s${sections.length}`, parentKey: null, title: section })
    }
    blocks.push({ ...printed, id: use === 1 ? id : `${id}@${use}`, sectionKey: `s${sections.length - 1}`, type: 'paragraph' })
  }
  return { ...doc, sections, blocks }
}

const PDF_BLOCK_TYPES: Partial<Record<PdfBlock['kind'], SourceBlockType>> = {
  paragraph: 'paragraph',
  list_item: 'list_item',
  equation: 'equation',
  caption: 'caption',
  table: 'table',
  code: 'code',
  footnote: 'footnote',
}

/**
 * Sections and blocks of a structured PDF parse, keeping each block's `pb-` ID, kind, callout,
 * label, and pages. `ps-root` becomes a top-level section titled like `articleParagraphs` names it,
 * and its child sections are top-level too. Headings and figures have no text of their own to search.
 */
function pdfSource(ir: StructuredParsedPdf, doc: Omit<ParsedSource, 'sections' | 'blocks'>): ParsedSource {
  const sections = ir.sections.map((s): ParsedSection => ({
    key: s.id,
    parentKey: s.parentId === ROOT_SECTION_ID ? null : s.parentId,
    title: pdfSectionLabel(s),
    role: s.role,
    pageStart: s.pageStart,
    pageEnd: s.pageEnd,
  }))
  const calloutById = new Map(ir.callouts.map((c) => [c.id, c]))
  const blocks = ir.blocks.flatMap((b): Array<ParsedBlock> => {
    const type = PDF_BLOCK_TYPES[b.kind]
    if (!type) { return [] }
    const callout = b.calloutId === null ? undefined : calloutById.get(b.calloutId)
    return [{
      id: b.id,
      sectionKey: b.sectionId,
      type,
      text: b.kind === 'table' && b.rows ? b.rows.map((row) => row.join(' | ')).join('\n') : b.text,
      label: (b.kind === 'equation' || b.kind === 'caption' ? b.label : null) ?? '',
      calloutKind: callout?.kind ?? null,
      calloutLabel: callout?.label ?? null,
      pageStart: b.pageStart,
      pageEnd: b.pageEnd,
    }]
  })
  return { ...doc, sections, blocks }
}

/**
 * Indexes a Web Source or PDF Source. A PDF Source whose `pdfMeta.parseHash` matches `structured`
 * is indexed from that parse, at content version `<pdf_hash>:<parseHash>`. Without the parse, an
 * index already current for that version is kept, and anything else is indexed from the stored
 * html. Returns null when the row does not exist.
 */
export function ensureWebSourceIndexed(webSourceId: string, structured?: { ir: StructuredParsedPdf; parseHash: string }): string | null {
  const row = db.select().from(webSources).where(eq(webSources.id, webSourceId)).get()
  if (!row) { return null }
  const kind = row.captureMethod === 'pdf_upload' ? 'pdf' : 'web'
  const range = row.pdfMeta?.pageRange
  const doc = {
    kind,
    refKey: `${kind}:${row.id}`,
    webSourceId: row.id,
    title: row.title,
    contentVersion: row.contentHash,
    pageCount: range ? range.end - range.start + 1 : null,
  } satisfies Omit<ParsedSource, 'sections' | 'blocks'>
  const parseHash = row.pdfMeta?.parseHash
  if (parseHash !== undefined && row.pdfHash !== null) {
    const contentVersion = `${row.pdfHash}:${parseHash}`
    if (structured?.parseHash === parseHash) { return indexSource(pdfSource(structured.ir, { ...doc, contentVersion })) }
    const indexed = db.select().from(sourceDocs).where(eq(sourceDocs.refKey, doc.refKey)).get()
    if (indexed?.contentVersion === contentVersion && indexed.searchVersion === SEARCH_TEXT_VERSION) { return indexed.id }
  }
  const paragraphs = articleParagraphs(row.html)
  // A Note can point at a PDF's section, and indexSource never replaces such a section.
  const contentVersion = kind === 'pdf' ? doc.contentVersion : extractionVersion(row.contentHash, paragraphs)
  return indexSource(htmlSource(paragraphs, { ...doc, contentVersion }))
}

/** Changes when the page changes or when articleParagraphs() reads the same page differently. */
function extractionVersion(pageVersion: string, paragraphs: Array<Paragraph>): string {
  return `${pageVersion}+${createHash('sha256').update(JSON.stringify(paragraphs)).digest('hex').slice(0, 16)}`
}

/** Indexes a Wikipedia article, fetching it if it is not cached. Returns null when Wikipedia has no such article. */
export async function ensureWikipediaIndexed(title: string): Promise<string | null> {
  const article = await getArticle(title)
  if (!article) { return null }
  const paragraphs = articleParagraphs(article.html)
  const pageVersion = article.revision === null
    ? `sha256:${createHash('sha256').update(article.html).digest('hex')}`
    : String(article.revision)
  return indexSource(
    htmlSource(paragraphs, {
      kind: 'wikipedia',
      refKey: `wikipedia:${article.title}`,
      webSourceId: null,
      title: article.title,
      contentVersion: extractionVersion(pageVersion, paragraphs),
      pageCount: null,
    }),
  )
}
